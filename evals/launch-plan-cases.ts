import { brandProfileContext } from "@/lib/brand-context";
import type { CatalogueProduct } from "@/lib/blueprint/catalogue";
import type { Grouping } from "@/lib/blueprint/categories";
import { buildReport, type RivalInput } from "@/lib/blueprint/report";
import type { Storefront } from "@/lib/blueprint/storefront";
import type { BlueprintSubject } from "@/lib/blueprint/tasks";
import type { BusinessStage, HeroProduct, MerchantProfile, PricingPosture, SalesChannel } from "@/lib/merchant-profile";
import type { BrandProfile } from "@/lib/types/database";

/**
 * Owners to check launch plans with: not selling yet and just started, under each
 * position on discounts. Invented stores throughout. Used like channel-draft-cases.ts.
 */
const NOW = new Date("2026-12-28T12:00:00Z");
export const PLAN_CHANNELS: SalesChannel[] = ["email_sms_klaviyo", "organic_ig_tiktok_creators", "seo"];

const products = (type: string, prices: Record<string, number>, over: Partial<CatalogueProduct> = {}): CatalogueProduct[] =>
  Object.entries(prices).map(([title, price]) => ({
    handle: title.toLowerCase().replace(/ /g, "-"), title, type, price, discountPct: 0, inStock: true, publishedAt: "2026-06-01T00:00:00Z", ...over,
  }));
const pages = (over: Partial<Storefront>): Storefront => ({ free_shipping: false, free_shipping_over: null, bundles: false, subscriptions: false, tools: [], best_sellers: null, ...over });
const rival = (name: string, items: CatalogueProduct[], storefront: Storefront): RivalInput => ({
  id: name, name, storefront, read: { products: items, currency: "USD", whole: true, checkedAt: NOW.toISOString() },
});

const RIVALS = [
  rival("North Roast", [
    ...products("Coffee", { "House Espresso": 16, "Dark Roast": 15, "Light Roast": 17, Decaf: 18, "Winter Blend": 21, "Geisha Reserve": 68 }),
    ...products("Bundles", { "Starter Trio Bundle": 42 }, { discountPct: 10 }),
  ], pages({ free_shipping: true, free_shipping_over: 50, bundles: true, subscriptions: true, best_sellers: ["House Espresso", "Dark Roast"] })),
  rival("Big Bean", [
    ...products("Coffee", { "Morning Blend": 14, "Colombia Single Origin": 19, "Ethiopia Single Origin": 20, "Two Pound Dark Roast": 34 }),
    ...products("Drinkware", { "Camp Mug": 22, "Glass Dripper": 38 }, { inStock: false }),
  ], pages({ subscriptions: true })),
];
const grouping: Grouping = { byAi: true, categoryOf: (p) => (p.type ? { name: p.type, fits: p.type !== "Drinkware" } : null) };
const HERO: HeroProduct = { title: "Morning Ritual Espresso", handle: "morning-ritual-espresso", price: 21, category: "Coffee", margin_tier: null };

function build(stage: BusinessStage, posture: PricingPosture) {
  const live = stage === "early_live";
  const heroes = live ? [HERO] : [];
  const profile = {
    name: "Harbor Coffee", categories: ["Coffee"], url: live ? "https://mine.example" : null, platform: live ? "shopify" : null, catalogue_source: "confirmed", currency: "USD",
    stage, target_niche: "Small-batch coffee for people who brew at home", pricing_posture: posture, priority_90d: "validate_offer", active_channels: PLAN_CHANNELS, hero_products: heroes,
  } as unknown as BrandProfile & MerchantProfile;
  const subject: BlueprintSubject = {
    report: buildReport({
      stage, rivals: RIVALS, ownCurrency: "USD", heroes, grouping, now: NOW,
      own: live ? { products: products("Coffee", { [HERO.title]: 21, "Harbor Decaf": 19 }), mayHaveMore: false, currency: "USD", storefront: pages({}) } : null,
    }),
    brand: brandProfileContext(profile) ?? "",
    check: { posture, stage, products: heroes.map((h) => h.title), ownHost: live ? "mine.example" : null },
  };
  return { name: `launch plan / ${stage} / ${posture}`, stage, posture, subject };
}

export const PLAN_CASES = (["early_prelaunch", "early_live"] as const).flatMap((stage) =>
  (["never_discount", "bundle_preferred", "competitive_match"] as const).map((posture) => build(stage, posture)),
);
