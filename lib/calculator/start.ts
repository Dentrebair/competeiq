import type { HeroProduct, PricingPosture } from "@/lib/merchant-profile";
import type { Alert } from "@/lib/types/database";

import { cutBreaksLimit } from "./margin";

/**
 * What the calculator opens with, and which of an owner's products a competitor's cut is about.
 *
 * `CalculatorStart` holds public facts only. It travels in links from emails and Slack, which
 * need no login and can be forwarded, so an owner's costs must never be added to it.
 */
export type CalculatorStart = {
  rival?: string;
  /** Their product, or how many of them are on sale. */
  item?: string;
  before?: number;
  after?: number;
  theirCurrency?: string;
  /** Their discount, in percent. */
  cut?: number;
  /** The owner's own product, with the price anyone can see in their store. */
  product?: string;
  price?: number;
  currency?: string;
};

const MAX_CUT = 90;
const TEXT_CHARS = 100;

type RivalMove = Pick<Alert, "event" | "signal_type" | "delta_pct">;
type Move = RivalMove & { matched_product?: string | null };

/** How deep a competitor's sale or price cut is. Null for anything that is neither. */
export function rivalCut({ event, signal_type: signal, delta_pct: delta }: RivalMove): number | null {
  // Alerts from before events were saved only have the signal that found them.
  const cheaper = event ? event === "promotion" || event === "price_cut" || event === "price_cut_held" : signal === "promo_discount" || signal === "sku_price_change";
  if (!cheaper) return null;
  return typeof delta === "number" && delta < 0 ? Math.min(MAX_CUT, Math.round(-delta)) : null;
}

/**
 * The owner's product a change is about: the one named, or the only one they have. Older alerts
 * name one. For the rest the owner says which, because nothing guesses for them (ADR-0015).
 */
export const matchedProduct = (title: string | null | undefined, products: HeroProduct[] | null | undefined): HeroProduct | null => {
  const named = title && products?.find((product) => product.title.toLowerCase() === title.toLowerCase());
  return named || (!title && products?.length === 1 ? products[0] : null);
};

/** The owner's products a cut like this would take below a limit they set. All of them count while nobody has said which one it is about. */
function underLimit({ hero_products: products }: { hero_products?: HeroProduct[] | null }, move: Move, cut: number): HeroProduct[] {
  const about = matchedProduct(move.matched_product, products);
  return (about ? [about] : (products ?? [])).filter((product) => cutBreaksLimit(product.price, product.costs, cut));
}

/**
 * The owner's position on discounts for one alert. Someone happy to match a price still never
 * wants to go below the limit they set, so there it becomes "bundle instead".
 */
export function postureFor(
  profile: { pricing_posture?: PricingPosture | null; hero_products?: HeroProduct[] | null } | null | undefined,
  move: Move,
): PricingPosture | null {
  const posture = profile?.pricing_posture ?? null;
  if (!profile || posture === "never_discount") return posture;
  const cut = rivalCut(move);
  return cut !== null && underLimit(profile, move, cut).length ? "bundle_preferred" : posture;
}

/**
 * For the model: which products a matching cut would take below the owner's limits. The
 * limits themselves and the costs behind them are not in it.
 */
export function limitNote(
  profile: { hero_products?: HeroProduct[] | null } | null | undefined,
  move: Move,
): string | null {
  const cut = rivalCut(move);
  if (cut === null || !profile) return null;
  const under = underLimit(profile, move, cut);
  if (under.length === 0) return null;
  return `Matching this ${cut}% cut would take these products of theirs below a limit the owner set: ${under.map(({ title }) => title).join(", ")}. Never suggest matching it, or any flat price cut on them. A bundle or an added extra is fine.`;
}

const number = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) && value > 0 && value < 1e8 ? value : undefined);
const words = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.replace(/\s+/g, " ").trim().slice(0, TEXT_CHARS) : undefined);
const code = (value: unknown): string | undefined => (typeof value === "string" && /^[A-Z]{3}$/.test(value) ? value : undefined);

/** Only what belongs in it, and only when it is usable. Also how one that arrived in a link is read. */
export function calculatorStart(value: unknown): CalculatorStart {
  const raw = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const cut = number(raw.cut);
  const all: CalculatorStart = {
    rival: words(raw.rival),
    item: words(raw.item),
    before: number(raw.before),
    after: number(raw.after),
    theirCurrency: code(raw.theirCurrency),
    cut: cut === undefined ? undefined : Math.min(MAX_CUT, Math.round(cut)),
    product: words(raw.product),
    price: number(raw.price),
    currency: code(raw.currency),
  };
  return Object.fromEntries(Object.entries(all).filter(([, entry]) => entry !== undefined));
}

/** For one alert, or null when it is not about a lower price. */
export function startFor(alert: Alert, profile: { hero_products?: HeroProduct[] | null; currency?: string | null } | null | undefined): CalculatorStart | null {
  const cut = rivalCut(alert);
  if (cut === null) return null;
  const product = matchedProduct(alert.matched_product, profile?.hero_products);
  return calculatorStart({
    rival: alert.competitor_name,
    item: alert.product_title,
    before: alert.previous_price,
    after: alert.current_price,
    theirCurrency: alert.currency?.toUpperCase(),
    cut,
    product: product?.title,
    price: product?.price,
    currency: profile?.currency?.toUpperCase(),
  });
}
