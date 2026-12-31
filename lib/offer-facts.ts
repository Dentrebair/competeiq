import { formatPrice } from "@/lib/format";

/**
 * Four things that change how much a sale or a sell-out matters: whether shoppers can still
 * leave their email or preorder, how often this store runs sales, what shipping adds, and
 * whether an ad promises something its page does not show.
 *
 * Kept on `alerts.facts`. Worked out by code, in lib/pipeline and lib/ads. Client-safe.
 */

/** What the buy button of a sold-out product offers instead. Missing when we could not tell. */
export type BuyButton = "sold_out" | "waitlist" | "preorder";

export type SaleHistory = {
  /** None before, one or two, or so many that it looks like routine. */
  kind: "first" | "some" | "often";
  /** Separate sales on these products before this one, in the last 90 days. */
  earlier: number;
  /** How many times we had looked before this one. */
  checks: number;
  /** The day of the first of those. */
  since: string;
  /** Watched closely for all 90 days, so "first" really means the first. */
  full?: boolean;
};

export type Shipping =
  | { status: "free_over"; over: number; /** What it costs below that, when they say it once and clearly. */ flat?: number }
  /** They mention free shipping without saying on which orders. */
  | { status: "mentioned" }
  | { status: "not_shown" };

/** What an ad promised that its page does not show. */
export type AdMismatch = { offer: string };

export type OfferFacts = { buy_button?: BuyButton; sale_history?: SaleHistory; shipping?: Shipping };

type Priced = { previous_price?: number | null; current_price?: number | null; currency?: string | null };

const day = (iso: string) => new Date(iso).toLocaleDateString("en", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const ordinal = (n: number) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;

const BUY_BUTTON: Record<BuyButton, string> = {
  sold_out: "The buy button says sold out. We saw no waitlist or preorder on the page.",
  waitlist: "The page offers to tell shoppers when it's back, so some will wait.",
  preorder: "The page takes preorders, so they may keep some of these sales.",
};

export function saleHistoryLine({ kind, earlier, checks, since, full }: SaleHistory): string {
  if (kind === "often") return `This is the ${ordinal(earlier + 1)} sale we've seen on this in 90 days, so it looks routine.`;
  if (kind === "some") return `We've seen ${earlier} earlier ${earlier === 1 ? "sale" : "sales"} on this in the last 90 days.`;
  if (full) return "This is their first sale on this in 90 days.";
  return `This is the first sale we've seen on this, in ${checks} earlier ${checks === 1 ? "check" : "checks"} since ${day(since)}.`;
}

export function shippingLine(shipping: Shipping, { previous_price: before, current_price: now, currency }: Priced): string {
  if (shipping.status === "mentioned") return "They mention free shipping, but not on which orders.";
  if (shipping.status === "not_shown") return "We couldn't see what they charge for shipping, so the full price may be higher.";
  const money = (value: number) => formatPrice(value, currency) ?? "";
  const { over, flat } = shipping;
  if (typeof now !== "number") return `They ship free over ${money(over)}.`;
  if (now >= over) return `They ship free over ${money(over)}, so ${money(now)} is the full price.`;
  const total = flat === undefined ? "" : ` With ${money(flat)} shipping it comes to ${money(now + flat)}.`;
  if (typeof before === "number" && before >= over) {
    return `At ${money(now)} it no longer ships free (that starts at ${money(over)}), so shoppers save less than it looks.${total}`;
  }
  return total ? total.trim() : `Shipping is extra: it's only free over ${money(over)}.`;
}

export const mismatchLine = ({ offer }: AdMismatch) => `One of their ads promises "${offer}", but we couldn't find that on the page it opens. Check it yourself before using it.`;

export function offerLines(facts: OfferFacts, prices: Priced): string[] {
  return [
    facts.buy_button ? BUY_BUTTON[facts.buy_button] : null,
    facts.sale_history ? saleHistoryLine(facts.sale_history) : null,
    facts.shipping ? shippingLine(facts.shipping, prices) : null,
  ].filter((line) => line !== null);
}

export type OfferTag = { label: string; tone: "alert" | "calm" | "plain" };

/** The one or two of these worth seeing before reading anything. */
export function offerTags(facts: OfferFacts & { ads?: { mismatch?: AdMismatch } } | null | undefined): OfferTag[] {
  const { buy_button: button, sale_history: history, ads } = facts ?? {};
  const tags: OfferTag[] = [];
  if (button === "preorder") tags.push({ label: "Taking preorders", tone: "plain" });
  if (button === "waitlist") tags.push({ label: "Waitlist open", tone: "plain" });
  if (button === "sold_out") tags.push({ label: "No waitlist seen", tone: "alert" });
  if (history?.kind === "often") tags.push({ label: "Regular sale", tone: "calm" });
  if (history?.kind === "first" && history.full) tags.push({ label: "First sale in 90 days", tone: "alert" });
  if (ads?.mismatch) tags.push({ label: "Ad offer not on page", tone: "alert" });
  return tags;
}
