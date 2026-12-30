import type { ApifyProduct, ApifyVariant } from "./signal-evaluation";

/**
 * Two scrapers can read a store, and this turns the second one's products into the first one's
 * shape, so nothing after this point knows which was used.
 *
 * `autofacts/shopify` is used only for brands with stock counts switched on (supabase/37). Its
 * product fields have the names we already read. Its sizes do not: a price there is an object
 * in minor units ("10500" for $105.00). Checked against a run of ours (Death Wish Coffee,
 * 5 products, 2026-12-30).
 */

type StockVariant = {
  id?: unknown;
  title?: unknown;
  sku?: unknown;
  price?: { current?: unknown; previous?: unknown; stockStatus?: unknown } | null;
  quantityAvailable?: unknown;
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

/**
 * A store shows at most this many of one size. Of 43 sizes on Death Wish Coffee's own pages, 13
 * said exactly 100 and none said more, so 100 means "100 or more" and is not a count.
 */
const COUNT_CEILING = 100;

/** How many are left in all sizes, or null when any size hides its number or is at the ceiling. */
function unitsLeft({ inventoryCount, inventoryAccuracy, variants = [] }: StockProduct): number | null {
  const count = number(inventoryCount);
  if (inventoryAccuracy !== "exact" || count === null || !Number.isInteger(count) || count < 0) return null;
  return variants.some((variant) => number(variant.quantityAvailable) === COUNT_CEILING) || (variants.length <= 1 && count === COUNT_CEILING) ? null : count;
}

function fromStockShape(product: StockProduct): ApifyProduct {
  const { variants = [], ...rest } = product;
  const scale = minorUnits(product);
  const price = (value: unknown) => {
    const amount = number(value);
    return amount && scale ? amount / scale : null;
  };
  return {
    ...(rest as Omit<ApifyProduct, "variants">),
    unitsLeft: unitsLeft(product),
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
