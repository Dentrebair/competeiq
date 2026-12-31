/**
 * What the owner says about their own business: how far along it is, whether it
 * discounts, what matters for the next 90 days, where it sells and which products
 * matter most. Always the owner's own answers, never guessed from their site.
 *
 * Pure and client-safe: the same check runs in the form and in the server action
 * (the one that counts), and the database holds the same rules (supabase/31).
 */

export type BusinessStage = "early_prelaunch" | "early_live" | "growth";
export type PricingPosture = "never_discount" | "bundle_preferred" | "competitive_match";
export type Priority90d =
  | "validate_offer"
  | "position_catalog"
  | "protect_margin"
  | "defend_roas"
  | "grow_subscriptions"
  | "clear_overstock";
export type SalesChannel =
  | "meta_ads"
  | "email_sms_klaviyo"
  | "google_shopping"
  | "organic_ig_tiktok_creators"
  | "tiktok_ads_shop"
  | "seo"
  | "youtube";
export type MarginTier = "low" | "medium" | "high";

/** How much of a product the owner has: whether they want to move it or hold on to it. */
export type StockLevel = "low" | "normal" | "extra";

/**
 * What a product costs the owner and how low they will go. All optional. Private: it is shown
 * only to them, after signing in, and never goes into a message, a link or a model call.
 */
export type ProductCosts = {
  /** To make or buy one. */
  unit_cost: number | null;
  /** Packing, shipping and card fees for one order. */
  order_cost: number | null;
  /** What each further item adds to the same box. */
  extra_item_cost: number | null;
  /** The least they want to make on an order. */
  min_profit: number | null;
  /** A price they never go below. */
  lowest_price: number | null;
  /** What the customer pays for shipping when buying one. */
  shipping_charged: number | null;
  stock: StockLevel | null;
};

export type HeroProduct = {
  title: string;
  /** Null when the owner typed the product in rather than choosing it from their store. */
  handle: string | null;
  price: number | null;
  category: string | null;
  margin_tier: MarginTier | null;
  /** Left out until the owner adds some. */
  costs?: ProductCosts;
};

export const NO_COSTS: ProductCosts = {
  unit_cost: null,
  order_cost: null,
  extra_item_cost: null,
  min_profit: null,
  lowest_price: null,
  shipping_charged: null,
  stock: null,
};

export type MerchantProfile = {
  stage: BusinessStage | null;
  target_niche: string | null;
  pricing_posture: PricingPosture | null;
  priority_90d: Priority90d | null;
  active_channels: SalesChannel[];
  hero_products: HeroProduct[];
};

export const EMPTY_MERCHANT_PROFILE: MerchantProfile = {
  stage: null,
  target_niche: null,
  pricing_posture: null,
  priority_90d: null,
  active_channels: [],
  hero_products: [],
};

export const MAX_HERO_PRODUCTS = 10;
export const MAX_NICHE_CHARS = 200;
const MAX_TITLE_CHARS = 200;
const MAX_CATEGORY_CHARS = 60;

export const STAGE_OPTIONS: Record<BusinessStage, { label: string; hint: string }> = {
  early_prelaunch: { label: "Not selling yet", hint: "You're working out a first product, price or offer." },
  early_live: { label: "Selling, under $1M a year", hint: "Your store is live and you're finding what works." },
  growth: { label: "Selling, $1M a year or more", hint: "You have steady sales and usually pay for ads." },
};

export const POSTURE_LABEL: Record<PricingPosture, string> = {
  never_discount: "We never discount",
  bundle_preferred: "We'd rather bundle or add value than cut prices",
  competitive_match: "We'll match a competitor's price when it makes sense",
};

export const PRIORITY_LABEL: Record<Priority90d, string> = {
  validate_offer: "Find out if our offer and price work",
  position_catalog: "Decide what to sell and how to stand out",
  protect_margin: "Protect our margin",
  defend_roas: "Keep our ads profitable",
  grow_subscriptions: "Grow subscriptions",
  clear_overstock: "Clear extra stock",
};

export const PRIORITIES_BY_STAGE: Record<BusinessStage, Priority90d[]> = {
  early_prelaunch: ["validate_offer", "position_catalog"],
  early_live: ["validate_offer", "position_catalog", "protect_margin", "defend_roas", "grow_subscriptions", "clear_overstock"],
  growth: ["protect_margin", "defend_roas", "grow_subscriptions", "clear_overstock"],
};

export const CHANNEL_LABEL: Record<SalesChannel, string> = {
  meta_ads: "Facebook and Instagram ads",
  email_sms_klaviyo: "Email and SMS",
  google_shopping: "Google Shopping and Search ads",
  organic_ig_tiktok_creators: "Instagram, TikTok and creators (unpaid)",
  tiktok_ads_shop: "TikTok ads and TikTok Shop",
  seo: "Search engines (SEO)",
  youtube: "YouTube",
};

export const MARGIN_LABEL: Record<MarginTier, string> = { low: "Low margin", medium: "Medium margin", high: "High margin" };

export const STOCK_LABEL: Record<StockLevel, string> = { low: "Running low", normal: "Normal", extra: "Extra to clear" };

export const isSalesChannel = (value: unknown): value is SalesChannel =>
  typeof value === "string" && Object.hasOwn(CHANNEL_LABEL, value);

export const isSelling = (stage: BusinessStage | null): boolean => stage === "early_live" || stage === "growth";

/** The stages the Launch Blueprint is for (ADR-0010). */
export const isEarlyStage = (stage: BusinessStage | null | undefined): boolean => stage === "early_prelaunch" || stage === "early_live";

export type MerchantProfileCheck = { ok: true; profile: MerchantProfile } | { ok: false; error: string };

const isKey = <T extends string>(options: Record<T, unknown>, value: unknown): value is T =>
  typeof value === "string" && Object.hasOwn(options, value);

/** Trimmed, on one line. Null when empty, undefined when it is not text or too long. */
function text(value: unknown, max: number): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/\s+/g, " ").trim();
  return clean.length > max ? undefined : clean || null;
}

const MAX_AMOUNT = 10_000_000;

/** Undefined when nothing was given, and null when something was that cannot be used. */
function productCosts(raw: unknown): ProductCosts | undefined | null {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object") return null;
  const given = raw as Record<string, unknown>;
  const costs = { ...NO_COSTS };
  for (const key of Object.keys(NO_COSTS) as (keyof ProductCosts)[]) {
    const value = given[key] ?? null;
    if (value === null) continue;
    if (key === "stock") {
      if (!isKey(STOCK_LABEL, value)) return null;
      costs.stock = value;
    } else {
      if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_AMOUNT) return null;
      costs[key] = value;
    }
  }
  return Object.values(costs).some((value) => value !== null) ? costs : undefined;
}

function heroProduct(raw: unknown): HeroProduct | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as Record<string, unknown>;
  const title = text(p.title, MAX_TITLE_CHARS);
  const handle = text(p.handle, MAX_TITLE_CHARS);
  const category = text(p.category, MAX_CATEGORY_CHARS);
  const price = p.price ?? null;
  const margin = p.margin_tier ?? null;
  if (!title || handle === undefined || category === undefined) return null;
  if (price !== null && (typeof price !== "number" || !Number.isFinite(price) || price < 0)) return null;
  if (margin !== null && !isKey(MARGIN_LABEL, margin)) return null;
  const costs = productCosts(p.costs);
  if (costs === null) return null;
  return { title, handle, category, price, margin_tier: margin, ...(costs ? { costs } : {}) };
}

/** Whether the answers are complete for the stage. The store address is checked where it is saved. */
export function checkMerchantProfile(input: unknown): MerchantProfileCheck {
  const fail = (error: string): MerchantProfileCheck => ({ ok: false, error });
  if (!input || typeof input !== "object") return fail("Those answers could not be read.");
  const d = input as Record<string, unknown>;

  const { stage } = d;
  if (!isKey(STAGE_OPTIONS, stage)) return fail("Choose where your business is today.");

  const niche = text(d.target_niche, MAX_NICHE_CHARS);
  if (niche === undefined) return fail(`Keep what you sell under ${MAX_NICHE_CHARS} characters.`);
  if (stage === "early_prelaunch" && !niche) return fail("Say what you plan to sell.");

  const { pricing_posture: posture, priority_90d: priority } = d;
  if (!isKey(POSTURE_LABEL, posture)) return fail("Choose how you feel about discounts.");
  if (!isKey(PRIORITY_LABEL, priority) || !PRIORITIES_BY_STAGE[stage].includes(priority)) {
    return fail("Choose your main goal for the next 90 days.");
  }

  if (!Array.isArray(d.active_channels) || !d.active_channels.every((c) => isKey(CHANNEL_LABEL, c))) {
    return fail("One of the sales channels wasn't recognised.");
  }
  const channels = [...new Set(d.active_channels as SalesChannel[])];
  if (stage === "growth" && channels.length === 0) return fail("Choose at least one place you sell or advertise.");

  // Nothing is on sale before launch, so there are no main products to hold on to.
  const rawProducts = stage === "early_prelaunch" ? [] : d.hero_products;
  if (!Array.isArray(rawProducts)) return fail("Your main products could not be read.");
  if (rawProducts.length > MAX_HERO_PRODUCTS) return fail(`Choose up to ${MAX_HERO_PRODUCTS} main products.`);
  const products: HeroProduct[] = [];
  for (const raw of rawProducts) {
    const product = heroProduct(raw);
    if (!product) return fail("One of your main products has a name, price or cost that can't be used.");
    if (!products.some((p) => sameProduct(p, product))) products.push(product);
  }
  if (stage === "growth" && products.length === 0) return fail("Choose at least one main product.");

  return {
    ok: true,
    profile: {
      stage,
      target_niche: niche,
      pricing_posture: posture,
      priority_90d: priority,
      active_channels: channels,
      hero_products: products,
    },
  };
}

export function sameProduct(a: Pick<HeroProduct, "handle" | "title">, b: Pick<HeroProduct, "handle" | "title">): boolean {
  if (a.handle && b.handle) return a.handle === b.handle;
  return a.title.toLowerCase() === b.title.toLowerCase();
}

/** A product as the owner and the model see it. Their costs are left out on purpose: see `ProductCosts`. */
export function heroProductLabel(product: HeroProduct, currency: string | null | undefined): string {
  const details = [
    product.price === null ? null : `${currency ? `${currency} ` : ""}${product.price.toFixed(2)}`,
    product.margin_tier ? MARGIN_LABEL[product.margin_tier].toLowerCase() : null,
    product.costs?.stock === "low" ? "running low" : product.costs?.stock === "extra" ? "extra stock to clear" : null,
  ].filter(Boolean);
  return details.length ? `${product.title} (${details.join(", ")})` : product.title;
}

const STAGE_FACT: Record<BusinessStage, string> = {
  early_prelaunch: "not selling yet, preparing a first product and offer",
  early_live: "live, selling under $1M a year",
  growth: "established, selling $1M a year or more",
};

/** One of the owner's own rules (supabase/34). No channel means it applies everywhere. */
export type BrandRuleText = { channel: SalesChannel | null; rule_text: string };
export const MAX_RULES = 20;
export const MAX_RULE_CHARS = 300;
export const MIN_RULE_CHARS = 3;

const NO_PRICE_CUTS =
  "Never recommend cutting a price or matching a competitor's discount. Suggest bundles, a free-shipping threshold, a gift with purchase, positioning, or holding steady instead.";

const POSTURE_FACT: Record<PricingPosture, string> = {
  never_discount: `they never discount. ${NO_PRICE_CUTS}`,
  bundle_preferred: `they prefer bundles and added value over price cuts. ${NO_PRICE_CUTS}`,
  competitive_match: "they will match a competitor's price when it makes sense. Say what it would cost them in margin if that is known.",
};

/**
 * The answers as lines for a model's <brand_profile> block, shared by the app and
 * the worker so every call sees the same facts. Empty until the owner has answered.
 */
export function merchantProfileLines(
  profile: Partial<MerchantProfile> & { currency?: string | null; rules?: BrandRuleText[] | null },
): string[] {
  const { stage, target_niche: niche, pricing_posture: posture, priority_90d: priority } = profile;
  const channels = profile.active_channels ?? [];
  const products = profile.hero_products ?? [];
  const lines: string[] = [];
  if (stage) lines.push(`Stated business stage: ${STAGE_FACT[stage]}`);
  if (niche) lines.push(`Stated niche: ${niche}`);
  if (posture) lines.push(`Stated position on discounts: ${POSTURE_FACT[posture]}`);
  if (priority) lines.push(`Stated main goal for the next 90 days: ${PRIORITY_LABEL[priority]}`);
  if (channels.length) {
    lines.push(
      `Stated sales channels${stage === "early_prelaunch" ? " (planned)" : ""}: ${channels.map((c) => CHANNEL_LABEL[c]).join(", ")}. Only suggest marketing actions for these.`,
    );
  }
  if (products.length) {
    lines.push(
      `Stated main products: ${products.map((p) => heroProductLabel(p, profile.currency)).join("; ")}. Use these exact names, and never name a product of theirs that is not listed.`,
    );
  }
  for (const rule of profile.rules ?? []) {
    lines.push(`Stated rule${rule.channel ? ` for ${CHANNEL_LABEL[rule.channel]}` : ""}, always follow it: ${rule.rule_text}`);
  }
  return lines;
}
