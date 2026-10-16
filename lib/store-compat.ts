import { asJson, get, type FetchResult } from "@/lib/store-reader";

/**
 * Can the Shopify Actor plausibly read this store? Checked from our own network
 * before suggesting a site and again before every Apify run.
 *
 * Apify has no preflight: its Run Actor API validates only that the input is
 * well-formed, and whether a site is password-protected, bot-blocked or headless
 * is only discovered by running. These probes catch the failures that are
 * deterministic and cheap to see, so a run (and its credits) is not spent on a
 * store we already know it cannot read.
 *
 * Two outcomes are deliberately different:
 *   blocked - a hard fact (password page, no product feed). No run is started.
 *   warning - it looks bot-protected, or did not answer, *from our server*.
 *             Apify's residential proxies are a different network, so a run is
 *             still allowed; the warning is shown and recorded.
 */

export type CompatStatus = "ok" | "warning" | "blocked";

export interface CompatEvidence {
  /** Products in the sampled page of the feed. */
  sampled: number;
  pricedCount: number;
  onSaleCount: number;
  /** Whether variants carry a boolean `available` — what the inventory signal reads. */
  availabilityExposed: boolean;
}

export interface CompatResult {
  status: CompatStatus;
  reasons: string[];
  evidence: CompatEvidence | null;
  checkedAt: string;
}

const FEED_SAMPLE = 50;

interface ShopifyVariant {
  price?: string | number | null;
  compare_at_price?: string | number | null;
  available?: unknown;
}
interface ShopifyProduct {
  variants?: ShopifyVariant[];
}

function num(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : typeof value === "number" ? value : NaN;
  return Number.isFinite(n) ? n : 0;
}

function isPasswordPage(response: FetchResult): boolean {
  try {
    if (/\/password\/?$/.test(new URL(response.finalUrl).pathname)) return true;
  } catch {
    // An unparseable URL is not evidence of a password page.
  }
  return /action=["']\/password["']|template-password|class=["'][^"']*password-page/i.test(response.body);
}

function isBotBlocked(response: FetchResult): boolean {
  if ([403, 429, 503].includes(response.status)) return true;
  return /<title>\s*(just a moment|attention required)/i.test(response.body);
}

function sampleEvidence(products: ShopifyProduct[]): CompatEvidence {
  let pricedCount = 0;
  let onSaleCount = 0;
  let availabilityExposed = false;

  for (const product of products) {
    const variants = product.variants ?? [];
    if (variants.some((v) => num(v.price) > 0)) pricedCount++;
    if (variants.some((v) => num(v.compare_at_price) > 0 && num(v.compare_at_price) > num(v.price))) {
      onSaleCount++;
    }
    if (variants.some((v) => typeof v.available === "boolean")) availabilityExposed = true;
  }

  return { sampled: products.length, pricedCount, onSaleCount, availabilityExposed };
}

/** Pure: turns two probe responses into a verdict. Kept apart from the network so it is testable. */
export function evaluateProbes(home: FetchResult, feed: FetchResult): Omit<CompatResult, "checkedAt"> {
  if (isPasswordPage(home) || isPasswordPage(feed)) {
    return {
      status: "blocked",
      reasons: ["The store is password-protected, so its catalogue is not public."],
      evidence: null,
    };
  }

  const json = asJson(feed) as { products?: unknown } | null;
  const products = json && Array.isArray(json.products) ? (json.products as ShopifyProduct[]) : null;

  if (products && products.length > 0) {
    return { status: "ok", reasons: [], evidence: sampleEvidence(products) };
  }

  if (isBotBlocked(feed) || isBotBlocked(home) || (feed.status === 0 && home.status === 0)) {
    return {
      status: "warning",
      reasons: [
        feed.status === 0 && home.status === 0
          ? "The store did not answer from our network. It may be slow or temporarily down."
          : "The store appears bot-protected from our network. A run will still be attempted through Apify's own proxies, but it may fail.",
      ],
      evidence: null,
    };
  }

  if (products && products.length === 0) {
    return {
      status: "blocked",
      reasons: ["The store's product feed is empty, so there is nothing to monitor."],
      evidence: null,
    };
  }

  return {
    status: "blocked",
    reasons: ["The store does not expose a readable product feed (/products.json). It may be a headless or restricted Shopify store."],
    evidence: null,
  };
}

export async function checkShopifyCompat(
  origin: string,
  fetcher: (url: string) => Promise<FetchResult> = get,
): Promise<CompatResult> {
  const base = origin.replace(/\/+$/, "");
  const [home, feed] = await Promise.all([
    fetcher(base),
    fetcher(`${base}/products.json?limit=${FEED_SAMPLE}`),
  ]);
  return { ...evaluateProbes(home, feed), checkedAt: new Date().toISOString() };
}
