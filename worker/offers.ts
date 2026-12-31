import type { AdFacts } from "@/lib/alert-events";
import { offerIn, pageShows } from "@/lib/ads/offer";
import type { Ad } from "@/lib/ads/library";
import type { AdMismatch, Shipping } from "@/lib/offer-facts";
import { saleHistory, type Watched } from "@/lib/pipeline/sale-history";
import { shippingFrom } from "@/lib/pipeline/shipping";
import type { DetectedChange } from "@/lib/pipeline/signal-evaluation";
import { PAUSE_MS, politeGet, wait } from "@/lib/polite-get";

import { logError } from "./log";

/**
 * What puts a sale in proportion: how often this store runs one, what shipping adds, and
 * whether the ads behind it match their page. All free to look up. None of it may hold an
 * alert back, so anything that cannot be read is simply left out.
 */

const isNewSale = (change: DetectedChange) => change.event === "promotion" && !change.facts.already_running;
const productsIn = (change: DetectedChange) => change.product_handles ?? (change.product_handle ? [change.product_handle] : []);

export async function addSaleHistory(changes: DetectedChange[], watched: (handles: string[]) => Promise<Watched>, now: Date): Promise<DetectedChange[]> {
  return Promise.all(
    changes.map(async (change) => {
      const handles = productsIn(change);
      if (!isNewSale(change) || handles.length === 0) return change;
      try {
        const history = saleHistory(await watched(handles), { products: handles.length, pct: Math.abs(change.delta_pct ?? 0) }, now);
        return history ? { ...change, facts: { ...change.facts, sale_history: history } } : change;
      } catch (error) {
        logError("sale_history_unreadable", error, { product: change.product_handle });
        return change;
      }
    }),
  );
}

const PRICE_EVENTS = new Set(["promotion", "price_cut", "price_rise"]);

/** The home page, and the shipping policy only where the first leaves something open. */
async function readShipping(store: string, currency: string | null): Promise<Shipping | null> {
  const home = await politeGet(store);
  if (!home.ok) return null;
  const first = shippingFrom([home.body], currency);
  if (first.status === "free_over" && first.flat !== undefined) return first;
  await wait(PAUSE_MS);
  const policy = await politeGet(new URL("/policies/shipping-policy", home.finalUrl).href).catch(() => null);
  return policy?.ok ? shippingFrom([home.body, policy.body], currency) : first;
}

/** The same for every price in one check, so it is read once. */
export async function addShipping(changes: DetectedChange[], store: string): Promise<DetectedChange[]> {
  const first = changes.find((change) => PRICE_EVENTS.has(change.event));
  if (!first) return changes;
  const shipping = await readShipping(store, first.currency?.toUpperCase() ?? null).catch((error: unknown) => {
    logError("shipping_unreadable", error);
    return null;
  });
  if (!shipping) return changes;
  return changes.map((change) => (PRICE_EVENTS.has(change.event) ? { ...change, facts: { ...change.facts, shipping } } : change));
}

/** Each is a request to their store. */
const MAX_AD_PAGES = 2;

/** An offer in one of these ads that the page it opens does not show. Null when all is well, or nobody can tell. */
export async function adMismatch(change: DetectedChange, backing: Ad[], ownLink: (link: string) => boolean): Promise<AdMismatch | null> {
  const promises = backing.flatMap((ad) => {
    const offer = offerIn(ad);
    const link = ad.links.find(ownLink);
    return offer && link ? [{ offer, link }] : [];
  });
  const discounts = [Math.abs(change.delta_pct ?? 0), change.facts.deepest_pct ?? 0];
  const opened = new Map<string, string | null>();
  for (const { offer, link } of promises) {
    if (!opened.has(link)) {
      if (opened.size >= MAX_AD_PAGES) continue;
      await wait(PAUSE_MS);
      const page = await politeGet(link).catch(() => null);
      opened.set(link, page?.ok ? page.body : null);
    }
    const html = opened.get(link);
    if (html && pageShows(offer, html, discounts) === false) return { offer: offer.words };
  }
  return null;
}

export const withMismatch = (ads: AdFacts, mismatch: AdMismatch | null): AdFacts => (mismatch ? { ...ads, mismatch } : ads);
