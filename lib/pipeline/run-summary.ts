import type { ScopeResult } from "@/lib/monitoring-scope";

import { productDiscount } from "./product-discount";
import type { ApifyProduct } from "./signal-evaluation";

/**
 * What one run actually pulled from a store, in numbers the operator can read
 * straight off a card. The first run of a competitor has nothing to compare against,
 * so it raises no price or stock alerts, but it still collected all of this, and
 * showing it is what tells the operator the check worked.
 *
 * Pure and client-safe: the worker writes it, the card reads it.
 */
export interface RunSummary {
  products: number;
  /** Products with a usable price. */
  priced: number;
  price_min: number | null;
  price_max: number | null;
  currency: string | null;
  /** Products with at least one size marked down from its own compare-at price. */
  on_sale: number;
  /** Products with a known stock status, and how many of those are in stock. */
  stock_known: number;
  in_stock: number;
  /** What was found against what the owner chose. Absent on runs recorded before supabase/30. */
  scope?: ScopeResult;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function inStock(product: ApifyProduct): boolean | null {
  if (typeof product.fullyOutOfStock === "boolean") return !product.fullyOutOfStock;
  if (typeof product.available === "boolean") return product.available;
  return null;
}

export function summarizeRun(products: ApifyProduct[]): RunSummary {
  const prices = products.map((p) => p.priceMin).filter(isNumber).filter((n) => n > 0);
  const stock = products.map(inStock).filter((v): v is boolean => v !== null);
  const currencies = products.map((p) => p.currency).filter((c): c is string => typeof c === "string" && c !== "");

  return {
    products: products.length,
    priced: prices.length,
    price_min: prices.length ? Math.min(...prices) : null,
    price_max: prices.length ? Math.max(...prices) : null,
    currency: currencies[0] ?? null,
    on_sale: products.filter((p) => productDiscount(p) !== null).length,
    stock_known: stock.length,
    in_stock: stock.filter(Boolean).length,
  };
}

/** One readable line: "5 products · $1.59–$299.99 · 0 on sale · 5 in stock". */
export function describeRunSummary(summary: RunSummary, format: (amount: number, currency: string | null) => string): string {
  const parts = [`${summary.products} ${summary.products === 1 ? "product" : "products"}`];
  if (summary.price_min !== null && summary.price_max !== null) {
    parts.push(
      summary.price_min === summary.price_max
        ? format(summary.price_min, summary.currency)
        : `${format(summary.price_min, summary.currency)}–${format(summary.price_max, summary.currency)}`,
    );
  }
  parts.push(`${summary.on_sale} on sale`);
  if (summary.stock_known > 0) parts.push(`${summary.in_stock} in stock`);
  return parts.join(" · ");
}
