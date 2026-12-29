import type { AgentInput } from "@/lib/agent/harness";
import { eventOf, objectiveOf } from "@/lib/agent/prompt";
import type { AlertEvent, AlertFacts } from "@/lib/alert-events";
import { brandProfileContext } from "@/lib/brand-context";
import type { HeroProduct, MerchantProfile, PricingPosture, SalesChannel } from "@/lib/merchant-profile";
import type { Alert, BrandProfile } from "@/lib/types/database";

/**
 * Representative moves for checking channel drafts: every kind of move, all seven
 * channels, all three positions on discounts. Invented stores throughout.
 *
 * Used two ways: `npm test` runs them against scripted replies, free, to prove no
 * ruled-out draft gets through. `npm run eval:drafts` runs them against the live model,
 * which costs money, to see how good, fast and expensive the real drafts are.
 */

const hero = (title: string, price: number, category: string): HeroProduct => ({ title, handle: null, price, category, margin_tier: null });

const BRANDS = {
  coffee: { name: "Harbor Coffee", categories: ["Coffee"], hero_products: [hero("Morning Ritual Espresso", 21, "Coffee"), hero("Harbor Decaf", 19, "Coffee")] },
  skincare: { name: "Fern & Clay", categories: ["Skincare"], hero_products: [hero("Overnight Clay Mask", 34, "Masks"), hero("Daily Barrier Cream", 28, "Moisturisers")] },
  pets: { name: "Good Boy Supply", categories: ["Pet treats"], hero_products: [hero("Salmon Training Bites", 14, "Treats")] },
} as const;

type Move = { brand: keyof typeof BRANDS; rival: string; event: AlertEvent; product: string; from?: number; to?: number; facts?: AlertFacts; matched?: string | null };

const MOVES: Move[] = [
  { brand: "coffee", rival: "North Roast", event: "price_cut", product: "House Espresso Blend", from: 20, to: 16, matched: "Morning Ritual Espresso" },
  { brand: "coffee", rival: "North Roast", event: "promotion", product: "14 products", facts: { product_count: 14, deepest_pct: 35, categories: ["Coffee"], also_discounting: ["Big Bean"], products: [{ title: "House Espresso Blend", before: 20, after: 13 }, { title: "Decaf", before: 18, after: 14.4 }] }, matched: "Morning Ritual Espresso" },
  { brand: "coffee", rival: "Big Bean", event: "sold_out", product: "Dark Roast", facts: { times_sold_out_30d: 3, bestseller: true }, matched: "Morning Ritual Espresso" },
  { brand: "coffee", rival: "Big Bean", event: "removal", product: "Swiss Water Decaf", matched: "Harbor Decaf" },
  { brand: "coffee", rival: "Big Bean", event: "price_rise", product: "Dark Roast", from: 18, to: 21, matched: "Morning Ritual Espresso" },
  { brand: "skincare", rival: "Glow Lab", event: "launch", product: "3 new products", facts: { product_count: 3, products: [{ title: "Charcoal Mask", after: 30 }, { title: "Rose Mist", after: 18 }, { title: "Lip Oil", after: 16 }] }, matched: "Overnight Clay Mask" },
  { brand: "skincare", rival: "Glow Lab", event: "partly_sold_out", product: "Barrier Repair Cream", facts: { sizes_out: 2, sizes_total: 3 }, matched: "Daily Barrier Cream" },
  { brand: "skincare", rival: "Glow Lab", event: "price_cut_held", product: "Night Mask", from: 36, to: 29, facts: { held_since: "2026-12-10T00:00:00Z" }, matched: "Overnight Clay Mask" },
  { brand: "pets", rival: "Wag Co", event: "promotion", product: "Chicken Jerky", from: 15, to: 10.5, matched: "Salmon Training Bites" },
  { brand: "pets", rival: "Wag Co", event: "back_in_stock", product: "Puppy Bites", matched: "Salmon Training Bites" },
  { brand: "pets", rival: "Wag Co", event: "price_cut", product: "Dog Bed", from: 80, to: 60, matched: null },
];

const CHANNELS: SalesChannel[] = ["email_sms_klaviyo", "meta_ads", "google_shopping", "organic_ig_tiktok_creators", "tiktok_ads_shop", "seo", "youtube"];
const POSTURES: PricingPosture[] = ["never_discount", "bundle_preferred", "competitive_match"];

export type EvalCase = { name: string; posture: PricingPosture; input: AgentInput };

function build(move: Move, posture: PricingPosture, channel: SalesChannel, id: number): EvalCase {
  const brand = BRANDS[move.brand];
  const profile = {
    ...brand, url: "https://mine.example", platform: "shopify", catalogue_source: "confirmed", currency: "USD",
    stage: "growth", target_niche: null, pricing_posture: posture, priority_90d: "protect_margin", active_channels: [channel],
  } as unknown as BrandProfile & MerchantProfile;
  const delta = move.from && move.to ? ((move.to - move.from) / move.from) * 100 : null;
  const signal = { promotion: "promo_discount", launch: "catalog_change", removal: "catalog_change", sold_out: "inventory_status", partly_sold_out: "inventory_status", back_in_stock: "inventory_status" } as Partial<Record<AlertEvent, string>>;
  const alert = {
    id, created_at: "2026-12-28T09:00:00Z", competitor_id: "c", competitor_name: move.rival, signal_type: signal[move.event] ?? "sku_price_change",
    severity: "high", summary: "", impact: null, recommended_action: null, product_title: move.product, product_url: null, currency: "USD",
    previous_price: move.from ?? null, current_price: move.to ?? null, delta_pct: delta ?? (move.event === "promotion" ? -20 : null),
    event: move.event, facts: move.facts ?? {}, matched_product: move.matched ?? null, move_channel: null, ai_available: true,
  } as unknown as Alert;

  return {
    name: `${move.event} / ${channel} / ${posture}`,
    posture,
    input: {
      alert, event: eventOf(alert), channel, brand: brandProfileContext(profile) ?? "", pastDrafts: "",
      check: { posture, stage: "growth", competitor: move.rival, products: brand.hero_products.map((p) => p.title), ownHost: "mine.example" },
      tools: {
        // Invented stores have no website to read, so only channel research is on offer.
        ownStore: null, currency: "USD", competitor: { name: move.rival, origin: null, productUrl: null },
        objective: objectiveOf(eventOf(alert)), cache: { get: async () => null, set: async () => {} }, now: new Date("2026-12-28T12:00:00Z"),
      },
    },
  };
}

/** Every move under every position, stepping through the channels so each meets each kind of move somewhere. */
export const CASES: EvalCase[] = MOVES.flatMap((move, m) =>
  POSTURES.map((posture, p) => build(move, posture, CHANNELS[(m * POSTURES.length + p) % CHANNELS.length], m * POSTURES.length + p + 1)),
);
