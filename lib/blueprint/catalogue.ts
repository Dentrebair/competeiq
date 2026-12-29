/**
 * One product, in the shape a Blueprint compares, whichever store it came from, and the
 * figures for a whole list of them. Plain arithmetic: no model, no network.
 */
export type CatalogueProduct = {
  handle: string;
  title: string;
  /** The store's own category name. Free text, so stores differ. */
  type: string | null;
  /** The price of its cheapest size. Null when none was read. */
  price: number | null;
  /** Percent off its own "was" price. 0 at full price. */
  discountPct: number;
  /** Null when the store does not say. */
  inStock: boolean | null;
  publishedAt: string | null;
};

/** What the worker reads back from `product_observations`. Numerics arrive as strings. */
export type ObservedProduct = {
  product_handle: string;
  product_title: string | null;
  product_type: string | null;
  price_min: string | number | null;
  discount_pct: string | number | null;
  in_stock: boolean | null;
  published_at: string | Date | null;
};

const positive = (value: unknown): number | null => {
  const number = value === null || value === undefined || value === "" ? NaN : Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
};

export function fromObservation(row: ObservedProduct): CatalogueProduct {
  return {
    handle: row.product_handle,
    title: row.product_title ?? row.product_handle,
    type: row.product_type?.trim() || null,
    price: positive(row.price_min),
    discountPct: positive(row.discount_pct) ?? 0,
    inStock: row.in_stock,
    publishedAt: row.published_at ? new Date(row.published_at).toISOString() : null,
  };
}

/** A product in a store's public feed (/products.json). Prices there are text. */
export type FeedProduct = {
  title?: string;
  handle?: string;
  product_type?: string | null;
  published_at?: string | null;
  variants?: { price?: string | number | null; compare_at_price?: string | number | null; available?: boolean }[];
};

export function fromFeed(product: FeedProduct): CatalogueProduct | null {
  if (!product.title || !product.handle) return null;
  const variants = product.variants ?? [];
  const prices = variants.map((v) => positive(v.price)).filter((p): p is number => p !== null);
  // Each size against its own "was" price, for the reason in lib/pipeline/product-discount.ts.
  const discounts = variants.map((v) => {
    const [price, was] = [positive(v.price), positive(v.compare_at_price)];
    return price && was && was > price ? ((was - price) / was) * 100 : 0;
  });
  const stock = variants.map((v) => v.available).filter((a): a is boolean => typeof a === "boolean");
  return {
    handle: product.handle,
    title: product.title,
    type: product.product_type?.trim() || null,
    price: prices.length ? Math.min(...prices) : null,
    discountPct: Math.round(Math.max(0, ...discounts) * 10) / 10,
    inStock: stock.length ? stock.some(Boolean) : null,
    publishedAt: product.published_at ?? null,
  };
}

/** Gift cards have a price and are not a product anyone competes with. */
export const isGiftCard = (product: Pick<CatalogueProduct, "title" | "type">) =>
  /\b(?:e-?)?gift ?-?cards?\b|\bgift certificates?\b/i.test(`${product.title} ${product.type ?? ""}`);

/** Sold as more than one thing, going by its name or category. */
export const isBundle = (product: Pick<CatalogueProduct, "title" | "type">) =>
  /\b(?:bundles?|multi-?packs?|\d+[- ]?packs?|packs? of \d+|variety packs?|value packs?|samplers?|sample packs?|starter kits?|gift sets?)\b/i.test(
    `${product.title} ${product.type ?? ""}`,
  );

export function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = sorted.length >> 1;
  return sorted.length % 2 ? sorted[middle] : Math.round(((sorted[middle - 1] + sorted[middle]) / 2) * 100) / 100;
}

/** Whole percentages, but one decimal under 1%, so a few products never read as none. */
const share = (part: number, whole: number): number | null => {
  if (whole === 0) return null;
  const percent = (part / whole) * 100;
  return percent > 0 && percent < 1 ? Math.max(0.1, Math.round(percent * 10) / 10) : Math.round(percent);
};

export type PriceSpread = { min: number; median: number; max: number };

export const priceSpread = (products: CatalogueProduct[]): PriceSpread | null => {
  const prices = products.map((p) => p.price).filter((p): p is number => p !== null);
  return prices.length ? { min: Math.min(...prices), median: median(prices)!, max: Math.max(...prices) } : null;
};

/** What a list of products adds up to. Every percentage is of the products it could be told for. */
export type StoreFigures = {
  products: number;
  price: PriceSpread | null;
  on_sale_pct: number | null;
  /** Average depth, of the products on sale. Null when nothing is. */
  average_discount_pct: number | null;
  bundle_pct: number | null;
  /** Listed, or listed again: a store can republish an old product. */
  new_30d: number;
  new_90d: number;
  /** Null when the store does not say what is in stock. */
  sold_out_pct: number | null;
};

const DAY_MS = 86_400_000;
export const listedWithin = (product: CatalogueProduct, days: number, now: Date): boolean => {
  const age = product.publishedAt ? now.getTime() - new Date(product.publishedAt).getTime() : NaN;
  return age >= 0 && age <= days * DAY_MS;
};

export function storeFigures(products: CatalogueProduct[], now: Date): StoreFigures {
  const onSale = products.filter((p) => p.discountPct > 0);
  const stock = products.filter((p) => p.inStock !== null);
  return {
    products: products.length,
    price: priceSpread(products),
    on_sale_pct: share(onSale.length, products.length),
    average_discount_pct: onSale.length ? Math.round(onSale.reduce((sum, p) => sum + p.discountPct, 0) / onSale.length) : null,
    bundle_pct: share(products.filter(isBundle).length, products.length),
    new_30d: products.filter((p) => listedWithin(p, 30, now)).length,
    new_90d: products.filter((p) => listedWithin(p, 90, now)).length,
    sold_out_pct: share(stock.filter((p) => !p.inStock).length, stock.length),
  };
}
