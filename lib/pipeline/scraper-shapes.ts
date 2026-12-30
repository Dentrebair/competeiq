import type { ApifyProduct, ApifyVariant } from "./signal-evaluation";

/**
 * Two scrapers can read a store, and this turns the second one's products into the first one's
 * shape, so nothing after this point knows which was used.
 *
 * `autofacts/shopify` is used only for brands with stock counts switched on (supabase/37). Its
 * product fields have the names we already read. Its sizes do not: a price there is an object
 * in minor units ("10500" for $105.00). Field names are from its published sample (December
 * 2026) and have not been checked against a run of ours.
 */

type StockVariant = {
  id?: unknown;
  title?: unknown;
  sku?: unknown;
  price?: { current?: unknown; previous?: unknown; stockStatus?: unknown } | null;
};
type StockProduct = Omit<ApifyProduct, "variants"> & { variants?: StockVariant[]; inventoryCount?: unknown; inventoryAccuracy?: unknown };

const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

const isStockShape = (product: ApifyProduct | StockProduct): product is StockProduct =>
  "inventoryAccuracy" in product || (product.variants ?? []).some((variant) => typeof variant?.price === "object" && variant.price !== null);

/**
 * How many minor units make one major unit, worked out from the product's own lowest price
 * rather than assumed: yen has none. Null when the two do not line up, and then the sizes
 * keep no price, because a price that is out by 100 is worse than none.
 */
function minorUnits(product: StockProduct): number | null {
  const lowest = Math.min(...(product.variants ?? []).map((variant) => number(variant.price?.current) ?? Infinity));
  const major = number(product.priceMin);
  if (!Number.isFinite(lowest) || !major || lowest <= 0) return null;
  return [1, 10, 100, 1000].find((scale) => Math.abs(lowest / scale - major) < 0.005 * Math.max(1, major)) ?? null;
}

function fromStockShape(product: StockProduct): ApifyProduct {
  const { variants = [], inventoryCount, inventoryAccuracy, ...rest } = product;
  const scale = minorUnits(product);
  const price = (value: unknown) => {
    const amount = number(value);
    return amount && scale ? amount / scale : null;
  };
  const count = number(inventoryCount);
  return {
    ...rest,
    // "Partial" means some sizes were hidden, so the total would be too low.
    unitsLeft: inventoryAccuracy === "exact" && count !== null && Number.isInteger(count) && count >= 0 ? count : null,
    variants: variants.map(
      (variant): ApifyVariant => ({
        variantId: text(variant.id) ?? number(variant.id),
        title: text(variant.title),
        sku: text(variant.sku),
        price: price(variant.price?.current),
        // Zero is how it writes "never had another price".
        compareAtPrice: price(variant.price?.previous),
        ...(typeof variant.price?.stockStatus === "string" ? { available: variant.price.stockStatus !== "OutOfStock" } : {}),
      }),
    ),
  };
}

export const normalizeProducts = (items: ApifyProduct[]): ApifyProduct[] =>
  items.map((product) => (product && isStockShape(product) ? fromStockShape(product) : product));
