import type { CatalogueProduct } from "@/lib/blueprint/catalogue";
import type { Grouping } from "@/lib/blueprint/categories";
import { buildReport, type OwnInput, type RivalInput } from "@/lib/blueprint/report";
import type { Storefront } from "@/lib/blueprint/storefront";
import type { BusinessStage, HeroProduct } from "@/lib/merchant-profile";

export const NOW = new Date("2026-12-28T12:00:00Z");
export const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();

export const product = (title: string, price: number | null, over: Partial<CatalogueProduct> = {}): CatalogueProduct => ({
  handle: title.toLowerCase().replace(/\W+/g, "-"),
  title,
  type: "Coffee",
  price,
  discountPct: 0,
  inStock: true,
  publishedAt: daysAgo(200),
  ...over,
});

/** One product per price, named after it. */
export const priced = (name: string, prices: number[], over: Partial<CatalogueProduct> = {}) => prices.map((price, i) => product(`${name} ${i + 1}`, price, over));

export const storefront = (over: Partial<Storefront> = {}): Storefront => ({
  free_shipping: false, free_shipping_over: null, bundles: false, subscriptions: false, tools: [], best_sellers: ["Dark Roast"], ...over,
});

export const rival = (name: string, products: CatalogueProduct[], over: Partial<RivalInput> & { currency?: string; whole?: boolean } = {}): RivalInput => ({
  id: name.toLowerCase(),
  name,
  read: { products, currency: over.currency ?? "USD", whole: over.whole ?? true, checkedAt: daysAgo(1) },
  storefront: storefront(),
  ...over,
});

/** One of the owner's main products. Without a handle it was typed in, not picked from their store. */
export const hero = (title: string, handle: string | null = null): HeroProduct => ({ title, handle, price: null, category: null, margin_tier: null });

/** Sorts by the store's own type, as the model would, with everything but "Mugs" in the niche. */
export const grouping: Grouping = {
  byAi: true,
  categoryOf: (p) => (p.type ? { name: p.type, fits: p.type !== "Mugs" } : null),
};

export const report = (
  rivals: RivalInput[],
  over: { stage?: BusinessStage; own?: OwnInput; ownCurrency?: string | null; heroes?: HeroProduct[]; grouping?: Grouping } = {},
) => buildReport({ stage: "early_prelaunch", own: null, ownCurrency: "USD", heroes: [], grouping, now: NOW, rivals, ...over });
