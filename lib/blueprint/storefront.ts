import { onSite } from "@/lib/agent/tools";
import { get, visibleText, type FetchResult } from "@/lib/store-reader";

/**
 * What a store's public pages show about its offers: free shipping, bundles,
 * subscriptions, the tools it runs, and its best sellers when it lists them.
 *
 * Checked against real pages on 2026-12-28 (test/fixtures/storefront). Two things that
 * bite: tool names cannot be searched for as words, because "bold" and "loop" are in
 * every page's styling, so each is known by its own web address; and some stores draw
 * the product list in the browser, so the best-seller page arrives empty.
 *
 * Finding nothing means it was not on the page, never that the store does not do it.
 */
export type Storefront = {
  free_shipping: boolean;
  /** The order value that unlocks free shipping, when the page says one. */
  free_shipping_over: number | null;
  bundles: boolean;
  subscriptions: boolean;
  tools: string[];
  /** First few products in the store's own best-selling order. Null when it does not show one. */
  best_sellers: string[] | null;
};

const TOOLS: Record<string, RegExp> = {
  "Klaviyo (email)": /klaviyo\.com/i,
  "Attentive (texts)": /attn\.tv/i,
  "Postscript (texts)": /postscript\.io/i,
  "Judge.me (reviews)": /judge\.me/i,
  "Yotpo (reviews)": /yotpo\.com/i,
  "Loox (reviews)": /loox\.io/i,
  "Okendo (reviews)": /okendo\.io/i,
  "Junip (reviews)": /junip\.co/i,
  "Stamped (reviews)": /stamped\.io/i,
  "Recharge (subscriptions)": /recharge(?:cdn|apps|payments)\.com/i,
  "Skio (subscriptions)": /skio\.com/i,
  "Ordergroove (subscriptions)": /ordergroove\.com/i,
  "Smile (rewards)": /smile\.io/i,
  "Rebuy (suggestions)": /rebuyengine\.com/i,
  "Gorgias (support)": /gorgias\./i,
};

const SYMBOL: Record<string, string> = { USD: "$", CAD: "$", AUD: "$", NZD: "$", SGD: "$", GBP: "£", EUR: "€", INR: "₹" };
const AMOUNT = "([$£€₹])\\s?(\\d[\\d,]*(?:\\.\\d{2})?)";
const THRESHOLDS = [
  new RegExp(`\\bfree\\s+(?:[a-z]+\\s+){0,3}?(?:shipping|delivery)\\b[^.!?$£€₹]{0,40}${AMOUNT}`, "i"),
  new RegExp(`\\b(?:over|above|spend|orders?)\\s+${AMOUNT}\\+?[^.!?$£€₹]{0,25}\\bfree\\s+(?:[a-z]+\\s+){0,2}?(?:shipping|delivery)\\b`, "i"),
];

export type Cues = Omit<Storefront, "best_sellers">;

/** `currency` is the store's own. A page can greet a visitor in another one, and those amounts are not its terms. */
export function readCues(html: string, currency: string | null): Cues {
  const text = visibleText(html);
  const found = THRESHOLDS.map((pattern) => pattern.exec(text)).find(Boolean);
  const amount = found ? Number(found[2].replace(/,/g, "")) : NaN;
  const own = !currency || !found || SYMBOL[currency] === found[1];
  return {
    free_shipping: /\bfree\s+(?:[a-z]+\s+){0,3}?(?:shipping|delivery)\b/i.test(text),
    free_shipping_over: own && amount > 0 ? amount : null,
    bundles: /\b(?:bundles?|multi-?packs?|build your own (?:box|pack|set))\b/i.test(text),
    subscriptions: /\bsubscriptions?\b|\bsubscribe\s*(?:&|and|\+)\s*save\b/i.test(text),
    tools: Object.keys(TOOLS).filter((tool) => TOOLS[tool].test(html)),
  };
}

const BEST_SELLERS = 5;

function mainHandles(html: string): string[] {
  const main = /<main[\s\S]*?<\/main>/i.exec(html)?.[0] ?? "";
  return [...new Set([...main.matchAll(/href=["'][^"']*\/products\/([^"'/?#]+)/gi)].map((match) => match[1]))];
}

/**
 * The store's best-selling order, or null when it cannot be trusted. The same list sorted
 * by name is the control: if both come out alike, the page ignored the sort.
 */
export function bestSellerHandles(bestSelling: string, byName: string): string[] | null {
  const best = mainHandles(bestSelling);
  const named = mainHandles(byName);
  let shared = 0;
  // Anything both open with is a fixed feature above the list, not part of it.
  while (shared < best.length && best[shared] === named[shared]) shared++;
  const ranked = best.slice(shared);
  return ranked.length >= BEST_SELLERS ? ranked.slice(0, BEST_SELLERS) : null;
}

const readable = (handle: string) => {
  let text = handle;
  try {
    text = decodeURIComponent(handle);
  } catch {
    // Kept as it is: a badly encoded link still names the product.
  }
  return text.replace(/-/g, " ").replace(/^./, (first) => first.toUpperCase());
};

/** Between two pages of one store, and before asking again when it says to slow down. */
const PAUSE_MS = 1_000;
const TOO_MANY_WAIT_MS = 4_000;

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Read a store's public pages, one at a time: a real store refused three at once. Null
 * when its home page could not be read. Free, and no Apify.
 */
export async function readStorefront(
  origin: string,
  currency: string | null,
  titles: Map<string, string>,
  pause: (ms: number) => Promise<void> = wait,
): Promise<Storefront | null> {
  const read = async (path: string): Promise<FetchResult> => {
    const page = await get(`${origin}${path}`);
    if (page.status !== 429) return page;
    await pause(TOO_MANY_WAIT_MS);
    return get(`${origin}${path}`);
  };

  const home = await read("/");
  if (!home.ok || !onSite(home.finalUrl, origin)) return null;
  await pause(PAUSE_MS);
  const best = await read("/collections/all?sort_by=best-selling");
  let handles: string[] | null = null;
  if (best.ok) {
    await pause(PAUSE_MS);
    const named = await read("/collections/all?sort_by=title-ascending");
    handles = named.ok ? bestSellerHandles(best.body, named.body) : null;
  }
  return {
    ...readCues(home.body, currency),
    best_sellers: handles?.map((handle) => titles.get(handle) ?? readable(handle)) ?? null,
  };
}
