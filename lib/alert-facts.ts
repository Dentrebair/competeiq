import { isFirstCheck, type AlertFacts } from "@/lib/alert-events";
import { formatPrice } from "@/lib/format";
import { tidyText } from "@/lib/tidy-text";

/**
 * What happened, in a plain sentence written by code from what was measured. No model.
 *
 * The worker saves it as `alerts.summary`, and every screen and message says the same thing,
 * so nothing AI-written is ever shown before the owner asks for it (ADR-0015).
 *
 * Client-safe.
 */
export type MeasuredChange = {
  event?: string | null;
  signal_type: string;
  product_title: string | null;
  previous_price: number | null;
  current_price: number | null;
  delta_pct: number | null;
  currency: string | null;
  facts?: AlertFacts | null;
};

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Alerts from before supabase/33 have no event, only the signal that found them. */
function eventOf({ event, signal_type: signal, delta_pct: delta, product_title: title }: MeasuredChange): string | null {
  if (event) return event;
  if (isFirstCheck({ product_title: title })) return "first_check";
  if (signal === "promo_discount") return "promotion";
  if (signal === "sku_price_change" && delta) return delta < 0 ? "price_cut" : "price_rise";
  return null;
}

/** Null when an old alert has too little measured to say anything. */
export function whatChanged(change: MeasuredChange): string | null {
  const { previous_price: was, current_price: now, delta_pct: delta, currency } = change;
  const facts = change.facts ?? {};
  const product = tidyText(change.product_title).trim() || "one of their products";
  const pct = typeof delta === "number" && Number.isFinite(delta) ? Math.abs(Math.round(delta)) : null;
  const [before, after] = [formatPrice(was, currency), formatPrice(now, currency)];
  const moved = before && after ? `, from ${before} to ${after}` : "";
  const several = facts.product_count;

  switch (eventOf(change)) {
    case "price_rise":
      return pct === null ? null : `They raised the price of ${product} by ${pct}%${moved}.`;
    case "price_cut":
      return pct === null ? null : `They cut the price of ${product} by ${pct}%${moved}.`;
    case "price_cut_held":
      return pct === null ? null : `${product} has stayed ${pct}% cheaper for at least two weeks${moved}.`;
    case "promotion":
      if (several) return `${count(several, "product")} went on sale together${pct === null ? "" : `, typically ${pct}% off`}${facts.deepest_pct ? ` and up to ${facts.deepest_pct}%` : ""}.`;
      return pct === null ? null : `${product} is on sale at ${pct}% off${moved}.`;
    case "sold_out":
      return `${product} is sold out.`;
    case "partly_sold_out":
      return `${facts.sizes_out} of ${facts.sizes_total} sizes or options of ${product} are sold out.`;
    case "back_in_stock":
      return `${product} is back in stock.`;
    case "launch":
      return several ? `They added ${count(several, "new product")}.` : `They added a new product: ${product}${after ? `, at ${after}` : ""}.`;
    case "removal":
      return several ? `${count(several, "product")} ${several === 1 ? "is" : "are"} gone from their store.` : `${product} is gone from their store.`;
    case "first_check":
      return `This was our first look at this store, so there is nothing to compare yet.${several ? ` We saved ${count(several, "product")}.` : ""}${
        facts.store_partly_read ? " The store may sell more." : ""
      }`;
    default:
      return null;
  }
}
