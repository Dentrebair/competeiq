import type { AdFacts } from "@/lib/alert-events";
import { adFacts, severityWithAds, type AdLook } from "@/lib/ads/match";
import { pageState, type PageState } from "@/lib/pipeline/page-check";
import { productHandle, type ApifyProduct, type BaselineEntry, type DetectedChange } from "@/lib/pipeline/signal-evaluation";
import { PAUSE_MS, politeGet, wait } from "@/lib/polite-get";

import { log, logError } from "./log";
import { lookAtAds, type AdTarget } from "./meta-ads";

/**
 * A second look before anyone is told: the product's own page, then Meta's ads.
 *
 * Neither may stop a run. A page that will not open to us is said to be unconfirmed, and ads
 * that could not be looked up are said to be unknown.
 */

/** Each page is a request to somebody's store, asked for one at a time. */
const MAX_PAGES = 10;

/** What each product's page did, for as many as were opened. */
async function openPages(targets: { handle: string; url: string | null }[]): Promise<Map<string, PageState>> {
  const states = new Map<string, PageState>();
  for (const { handle, url } of targets.slice(0, MAX_PAGES)) {
    if (states.size > 0) await wait(PAUSE_MS);
    try {
      states.set(handle, url ? pageState(await politeGet(url)) : "unknown");
    } catch (error) {
      logError("page_check_failed", error, { handle });
      states.set(handle, "unknown");
    }
  }
  return states;
}

/** Products that dropped out of the store's list but whose page still opens, so they are not gone. */
export async function stillOpen(handles: string[], baseline: BaselineEntry[]): Promise<Set<string>> {
  const url = new Map(baseline.map((row) => [row.product_handle, row.product_url ?? null]));
  const states = await openPages(handles.map((handle) => ({ handle, url: url.get(handle) ?? null })));
  return new Set([...states].filter(([, state]) => state === "works").map(([handle]) => handle));
}

type UnitsLeft = Map<string, { units: number; on: string }>;

/**
 * How many were left before and now, on a sale or a sell-out, when the store shows both. An
 * extra fact: a store that hides its stock, as most do, changes nothing about the alert.
 */
export async function addUnitsLeft(changes: DetectedChange[], products: ApifyProduct[], lastShown: () => Promise<UnitsLeft>): Promise<DetectedChange[]> {
  const now = new Map(products.map((product) => [productHandle(product), product.unitsLeft]).filter((entry): entry is [string, number] => typeof entry[1] === "number"));
  const gains = (change: DetectedChange) => (saysSoldOut(change) || change.event === "promotion") && now.has(change.product_handle ?? "");
  if (!changes.some(gains)) return changes;
  const before = await lastShown().catch((error: unknown): UnitsLeft => {
    logError("units_left_unreadable", error);
    return new Map();
  });
  return changes.map((change) => {
    const was = gains(change) ? before.get(change.product_handle!) : undefined;
    const left = now.get(change.product_handle ?? "");
    if (!was || left === undefined || was.units === left) return change;
    return { ...change, facts: { ...change.facts, stock: { before: was.units, now: left, since: was.on } } };
  });
}

const saysSoldOut = (change: DetectedChange) => change.event === "sold_out" || change.event === "partly_sold_out";

export interface CheckedStock {
  changes: DetectedChange[];
  /** Not reported, because the page is broken or gone. Their stock is left as it was, so a real sell-out is still found next time. */
  held: Set<string>;
}

/** Open the page of everything said to be sold out. A broken page also looks sold out from a list. */
export async function confirmStock(changes: DetectedChange[]): Promise<CheckedStock> {
  const targets = changes.filter(saysSoldOut).map((change) => ({ handle: change.product_handle ?? "", url: change.product_url }));
  if (targets.length === 0) return { changes, held: new Set() };
  const states = await openPages(targets);
  const broken = (state: PageState | undefined) => state === "gone" || state === "down";
  const held = new Set([...states].filter(([, state]) => broken(state)).map(([handle]) => handle));
  if (held.size) log("sold_out_not_confirmed", { products: [...held] });
  return {
    held,
    changes: changes
      .filter((change) => !(saysSoldOut(change) && held.has(change.product_handle ?? "")))
      .map((change) => {
        const state = saysSoldOut(change) ? states.get(change.product_handle ?? "") : undefined;
        if (!state) return change;
        return { ...change, facts: { ...change.facts, page_check: state === "works" ? "opened" : "not_opened" } };
      }),
  };
}

/** Ads can back a sale or be wasted on something nobody can buy. For anything else they say nothing. */
const adsMatter = (change: DetectedChange) => saysSoldOut(change) || (change.event === "promotion" && !change.facts.already_running);
/** The lookup costs money, so only a new sale worth telling them about or a sold-out product pays for one. */
const worthALook = (change: DetectedChange) => change.event === "sold_out" || (change.event === "promotion" && adsMatter(change) && change.severity !== "low");

export interface MissingProduct {
  handle: string;
  title: string;
  url: string | null;
}

export interface CheckedAds {
  changes: DetectedChange[];
  /** Products missing from the store today whose page is gone, while an ad still points to it. */
  deadAds: (MissingProduct & { ads: AdFacts })[];
}

const handlesOf = (change: DetectedChange) => change.product_handles ?? (change.product_handle ? [change.product_handle] : []);

/** The addresses that count as the competitor's own site. */
function hostsOf(competitor: AdTarget): string[] {
  const hosts = [competitor.domain];
  try {
    hosts.push(new URL(competitor.url).hostname);
  } catch {
    // The domain alone will do.
  }
  return hosts.filter(Boolean);
}

export async function checkAds(competitor: AdTarget, changes: DetectedChange[], missing: MissingProduct[]): Promise<CheckedAds> {
  if (!changes.some(worthALook)) return { changes, deadAds: [] };
  const look: AdLook = await lookAtAds(competitor);
  const hosts = hostsOf(competitor);

  const suspects = missing
    .map((product) => ({ ...product, ads: adFacts({ event: "removal", handles: [product.handle] }, look, hosts) }))
    .filter(({ ads }) => ads.status === "found");
  const pages = await openPages(suspects);

  return {
    deadAds: suspects.filter(({ handle }) => pages.get(handle) === "gone"),
    changes: changes.map((change) => {
      if (!adsMatter(change)) return change;
      const ads = adFacts({ event: change.event, handles: handlesOf(change) }, look, hosts);
      return { ...change, severity: severityWithAds(change, ads), facts: { ...change.facts, ads } };
    }),
  };
}
