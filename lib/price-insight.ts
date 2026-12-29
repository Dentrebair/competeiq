import type { Alert, BrandProfile } from "@/lib/types/database";

/**
 * Two facts the operator can verify from data we already hold, so neither
 * claims more than it knows:
 *
 *   - where a competitor's price sits against the operator's own price range
 *     (brand_profile.price_min/max — a range, not a per-product match, so it is
 *     worded as a position and never as "undercuts your X");
 *   - a product's price history, rebuilt from the price alerts for that product.
 *
 * Neither reads competitor_products or baseline_history: the app is not meant
 * to see those (supabase/07), and alerts already carry what these need.
 */

function money(value: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en", {
      style: "currency",
      currency,
      maximumFractionDigits: value % 1 === 0 ? 0 : 2,
    }).format(value);
  } catch {
    return `${value} ${currency}`;
  }
}

export type PricePosition = { tone: "below" | "within" | "above"; text: string };

/** Null whenever the comparison would be a guess: no profile range, no price, or different currencies. */
export function pricePosition(
  alert: Pick<Alert, "current_price" | "currency">,
  profile: Pick<BrandProfile, "price_min" | "price_max" | "currency"> | null,
): PricePosition | null {
  if (!profile) return null;
  const { price_min: min, price_max: max } = profile;
  const price = alert.current_price;
  if (min === null || max === null || price === null) return null;
  if (!alert.currency || !profile.currency) return null;
  if (alert.currency.toUpperCase() !== profile.currency.toUpperCase()) return null;

  const currency = profile.currency;
  if (price < min) {
    return { tone: "below", text: `Below your lowest price (${money(min, currency)})` };
  }
  if (price > max) {
    return { tone: "above", text: `Above your highest price (${money(max, currency)})` };
  }
  return {
    tone: "within",
    text: `Within your price range (${money(min, currency)}–${money(max, currency)})`,
  };
}

/**
 * Oldest-first prices for the alert's product: where it started, then the price
 * after each recorded change. Null below three points — two points is the
 * before/after the evidence block already shows, so a chart would add nothing.
 */
export function priceSeries(alerts: Alert[], alert: Alert): number[] | null {
  if (alert.signal_type !== "sku_price_change" || !alert.product_handle || !alert.competitor_id) {
    return null;
  }

  const changes = alerts
    .filter(
      (a) =>
        a.signal_type === "sku_price_change" &&
        // Reports an earlier cut again, so it is not a new price.
        a.event !== "price_cut_held" &&
        a.competitor_id === alert.competitor_id &&
        a.product_handle === alert.product_handle &&
        typeof a.previous_price === "number" &&
        typeof a.current_price === "number",
    )
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  if (changes.length < 2) return null;
  return [changes[0].previous_price as number, ...changes.map((a) => a.current_price as number)];
}
