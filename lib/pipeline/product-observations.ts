import { inStockStatus, productHandle, publishedAt, type ApifyProduct } from "./signal-evaluation";
import { productDiscount } from "./product-discount";

/**
 * A `product_observations` row (supabase/30): what one Collection Run read about one
 * product, sizes included. Kept for every run, unlike the Baseline, which only holds
 * the latest. Rules that need history (how long a size has been out of stock, how a
 * price moved over a month) read from here.
 */
export interface ObservationRow {
  competitor_id: string;
  run_id: string;
  product_handle: string;
  product_title: string | null;
  /** The store's own category name (supabase/35). */
  product_type: string | null;
  currency: string | null;
  price_min: number | null;
  price_max: number | null;
  compare_at_price: number | null;
  discount_pct: number | null;
  in_stock: boolean | null;
  /** How many the store showed in all, for the few that do (supabase/37). */
  units_left: number | null;
  variants: {
    id: string | null;
    title: string | null;
    sku: string | null;
    price: number | null;
    compare_at: number | null;
    available: boolean | null;
    options: Record<string, string>;
  }[];
  published_at: string | null;
}

const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

/** One row per product, first occurrence wins, matching baselineRows. */
export function observationRows(products: ApifyProduct[], competitorId: string, runId: string): ObservationRow[] {
  const rows = new Map<string, ObservationRow>();

  for (const product of products) {
    const handle = productHandle(product);
    if (!handle || rows.has(handle)) continue;
    const discount = productDiscount(product);
    rows.set(handle, {
      competitor_id: competitorId,
      run_id: runId,
      product_handle: handle,
      product_title: product.title || null,
      product_type: product.productType?.trim() || null,
      currency: product.currency || null,
      price_min: number(product.priceMin),
      price_max: number(product.priceMax),
      compare_at_price: discount?.compareAt ?? null,
      discount_pct: discount ? Math.round(discount.pct * 10) / 10 : null,
      in_stock: inStockStatus(product),
      units_left: product.unitsLeft ?? null,
      variants: (product.variants ?? []).map((variant) => ({
        // Shopify ids are larger than some JSON readers keep exactly, so stored as text.
        id: variant.variantId == null ? null : String(variant.variantId),
        title: variant.title ?? null,
        sku: variant.sku ?? null,
        price: number(variant.price),
        compare_at: number(variant.compareAtPrice),
        available: typeof variant.available === "boolean" ? variant.available : null,
        options: variant.selectedOptions ?? {},
      })),
      published_at: publishedAt(product),
    });
  }
  return [...rows.values()];
}
