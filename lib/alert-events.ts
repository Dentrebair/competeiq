import { CHANNEL_LABEL, type SalesChannel } from "@/lib/merchant-profile";

/**
 * What happened, one level finer than the signal that caught it.
 *
 * A signal type says what is being monitored; an event says what it turned out to be:
 * `sku_price_change` is a rise, a cut, or a cut that has lasted. Set by the rules in
 * lib/pipeline/growth-rules.ts, stored on `alerts.event`, and null on alerts written
 * before supabase/33.
 *
 * Client-safe: the worker writes these and the browser reads them.
 */
export const ALERT_EVENTS = [
  "sold_out",
  "partly_sold_out",
  "back_in_stock",
  "promotion",
  "price_rise",
  "price_cut",
  "price_cut_held",
  "launch",
  "removal",
  "first_check",
] as const;

export type AlertEvent = (typeof ALERT_EVENTS)[number];

/** What kind of opening or threat this is. The first check of a store is neither. */
export const EVENT_BADGE: Record<AlertEvent, string | null> = {
  sold_out: "Stockout arbitrage",
  partly_sold_out: "Stockout arbitrage",
  back_in_stock: "Back in stock",
  promotion: "Promo shield",
  price_rise: "Margin opportunity",
  price_cut: "Price cut",
  price_cut_held: "Strategic repositioning",
  launch: "Catalog intel",
  removal: "Discontinued product",
  first_check: null,
};

/** The measurements behind an alert, stored as JSON on `alerts.facts`. Only what applies is present. */
export type AlertFacts = {
  /** Set when one alert covers several products. */
  product_count?: number;
  /** Up to five of them, with prices when the event is about price. */
  products?: { title: string; before?: number | null; after?: number | null }[];
  /** The deepest discount among them, in percent. */
  deepest_pct?: number;
  /** The store's own product types, for spotting two rivals discounting the same thing. */
  categories?: string[];
  /** Other monitored competitors that put the same category on sale in the last 48 hours. */
  also_discounting?: string[];
  /** On sale the first time we looked, so when it started is unknown. */
  already_running?: boolean;
  sizes_out?: number;
  sizes_total?: number;
  times_sold_out_30d?: number;
  /** Sold out again after a restock at least twice in 30 days. */
  bestseller?: boolean;
  /** When a price cut that has lasted was first seen. */
  held_since?: string;
  /** The first check stopped before the end of the store. */
  store_partly_read?: boolean;
  /** The severity the rules gave before it was found to touch none of the owner's main products. */
  lowered_from?: "high" | "medium" | "low";
};

export function isAlertEvent(value: unknown): value is AlertEvent {
  return typeof value === "string" && (ALERT_EVENTS as readonly string[]).includes(value);
}

export function eventBadge(event: string | null | undefined): string | null {
  return isAlertEvent(event) ? EVENT_BADGE[event] : null;
}

/**
 * Where an alert is shown: with the things that need attention, or in the weekly digest.
 *
 * Unclassified means the wording failed, not that the change is small, so it always
 * needs attention. A price cut that has lasted two weeks is a trend, already reported
 * once on the day it happened.
 */
export function alertSurface(alert: {
  severity: string;
  ai_available: boolean;
  event?: string | null;
}): "attention" | "weekly" {
  if (alert.event === "price_cut_held") return "weekly";
  if (!alert.ai_available) return "attention";
  return alert.severity.toLowerCase() === "low" ? "weekly" : "attention";
}

/** Where a suggested move happens: the owner's own store, or one of the channels they use. */
export type MoveChannel = "store" | SalesChannel;

export function moveChannelLabel(channel: string | null | undefined): string | null {
  if (channel === "store") return "Your store";
  return channel && Object.hasOwn(CHANNEL_LABEL, channel) ? CHANNEL_LABEL[channel as SalesChannel] : null;
}

/** The facts worth a line of their own beside the evidence. */
export function factLines(alert: { event?: string | null; facts?: AlertFacts | null }): string[] {
  const facts = alert.facts ?? {};
  const lines: string[] = [];
  if (facts.also_discounting?.length) {
    lines.push(`Also discounting this category in the last 48 hours: ${facts.also_discounting.join(", ")}.`);
  }
  if (facts.already_running) lines.push("It was already on sale the first time we checked, so we don't know when the sale started.");
  if (facts.times_sold_out_30d && facts.times_sold_out_30d > 1) {
    lines.push(
      `Sold out ${facts.times_sold_out_30d} times in the last 30 days${facts.bestseller ? ", so it is likely a bestseller" : ""}.`,
    );
  }
  if (facts.held_since) lines.push(`The lower price was first seen on ${facts.held_since.slice(0, 10)} and has not gone back up.`);
  if (alert.event === "removal") lines.push("Missing from the store in checks at least 48 hours apart.");
  return lines;
}
