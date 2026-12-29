import type { ApifyProduct } from "./signal-evaluation";

export interface ProductDiscount {
  compareAt: number;
  price: number;
  /** Percent off, unrounded. */
  pct: number;
}

const isNumber = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value);

function markdown(compareAt: unknown, price: unknown): ProductDiscount | null {
  if (!isNumber(compareAt) || !isNumber(price) || !(price > 0) || !(compareAt > price)) return null;
  return { compareAt, price, pct: ((compareAt - price) / compareAt) * 100 };
}

/**
 * The deepest real discount on a product, or null when nothing is marked down.
 *
 * Each size is compared with its own "was" price. The product-level figures cannot
 * be used when sizes are present: the compare-at price is the highest of any size and
 * the price is the lowest of any size, so a $60 bag marked down from $70 beside a $20
 * bag at full price would read as 71% off.
 */
export function productDiscount(product: ApifyProduct): ProductDiscount | null {
  if (product.variants?.length) {
    return product.variants.reduce<ProductDiscount | null>((deepest, variant) => {
      const own = markdown(variant.compareAtPrice, variant.price);
      return own && (!deepest || own.pct > deepest.pct) ? own : deepest;
    }, null);
  }
  return markdown(product.compareAtPrice, product.priceMin);
}

/**
 * What a product costs when it is not on sale: its cheapest size at that size's "was"
 * price, or at its price when it has none. Null when no price was read.
 */
export function regularPrice(product: ApifyProduct): number | null {
  const regular = (compareAt: unknown, price: unknown) =>
    !isNumber(price) ? null : isNumber(compareAt) && compareAt > price ? compareAt : price;
  const sizes = (product.variants ?? [])
    .map((variant) => regular(variant.compareAtPrice, variant.price))
    .filter((price): price is number => price !== null);
  return sizes.length ? Math.min(...sizes) : regular(product.compareAtPrice, product.priceMin);
}
