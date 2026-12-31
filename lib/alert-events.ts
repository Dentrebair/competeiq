import { CHANNEL_LABEL, type SalesChannel } from "@/lib/merchant-profile";
import { mismatchLine, offerLines, type AdMismatch, type OfferFacts } from "@/lib/offer-facts";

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

/** Why it is not known whether a competitor is advertising something. */
export type NoAdsReason =
  /** Ad checks are switched off for the brand, or this month's are used up. */
  | "off"
  | "limit"
  /** No Facebook page is known, and a search of the library found nothing. */
  | "no_page"
  /** The library returned nothing at all, which could also mean it could not be read. */
  | "empty"
  /** There were more ads than were read, and none of those matched. */
  | "too_many"
  /** They run ads filled in from their product feed, so what each one shows cannot be told. */
  | "catalogue"
  | "failed";

/** What Meta's Ad Library says about the thing that changed (lib/ads/match.ts). */
export type AdFacts = {
  /** "unavailable" is never the same as "none": it means nobody knows. */
  status: "found" | "none" | "unavailable";
  reason?: NoAdsReason;
  count?: number;
  /** There may be more than `count`. */
  at_least?: boolean;
  /** Up to three opening lines, in the competitor's own words. */
  hooks?: string[];
  /** When the oldest of them started, as a date. */
  since?: string;
  /** One of the ads, in Meta's library. */
  url?: string;
  /** They are paying to send people to a page that sells nothing. */
  dead_end?: "sold_out" | "missing";
  /** One of them promises an offer its page does not show. For checking by hand. */
  mismatch?: AdMismatch;
};

/** The measurements behind an alert, stored as JSON on `alerts.facts`. Only what applies is present. */
export type AlertFacts = OfferFacts & {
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
  /** Set when their ads were looked at for this change. */
  ads?: AdFacts;
  /** Whether their product page opened when we checked, before saying it sold out. */
  page_check?: "opened" | "not_opened";
  /** How many units their store showed before and now. Only the few stores that show it. */
  stock?: { before: number; now: number; since: string };
  /** The severity the rules gave before it was found to touch none of the owner's main products. */
  lowered_from?: "high" | "medium" | "low";
};

export function isAlertEvent(value: unknown): value is AlertEvent {
  return typeof value === "string" && (ALERT_EVENTS as readonly string[]).includes(value);
}

/**
 * The first look at a store, saved so later checks have something to compare with. It is
 * not something the competitor did. Alerts from before supabase/33 have only the title.
 */
export function isFirstCheck(alert: { event?: string | null; product_title?: string | null }): boolean {
  return alert.event === "first_check" || (!alert.event && Boolean(alert.product_title?.startsWith("Baseline established")));
}

export function eventBadge(event: string | null | undefined): string | null {
  return isAlertEvent(event) ? EVENT_BADGE[event] : null;
}

/** How many of the newest alerts the app loads. The badge counts the same ones the page lists. */
export const ALERTS_SHOWN = 300;

/**
 * Where an alert is shown: with the things that need attention, or in the weekly digest.
 *
 * An older alert that was never rated always needs attention: nobody said it was small. A price cut that has lasted two weeks is a trend, already reported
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

export type AdBadge = { label: string; tone: "alert" | "calm" | "unknown" };

/** The ad half of an alert's label, or null when ads were never part of the question. */
export function adBadge(facts: AlertFacts | null | undefined): AdBadge | null {
  const ads = facts?.ads;
  if (!ads) return null;
  if (ads.status === "none") return { label: "No matching ads", tone: "calm" };
  if (ads.status === "unavailable") return { label: "Ads not checked", tone: "unknown" };
  if (ads.dead_end === "sold_out") return { label: "Ads to a sold-out page", tone: "alert" };
  if (ads.dead_end === "missing") return { label: "Ads to a missing page", tone: "alert" };
  return { label: "Active ads", tone: "alert" };
}

const WHY_NOT_CHECKED: Record<NoAdsReason, string> = {
  off: "Ad checks are switched off for your account.",
  limit: "This month's ad checks are used up.",
  no_page: "Add their Facebook page under Competitors to check.",
  empty: "Meta's library returned nothing for them, which may only mean it couldn't be read.",
  too_many: "They run more ads than we read, and none of those we read point to this.",
  catalogue: "Some of their ads are filled in from their whole catalogue, so we can't tell what those show.",
  failed: "The lookup didn't work this time.",
};

const dayAndMonth = (iso: string) =>
  new Date(iso).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });

/** What is known about their ads, in a sentence or two. "Not known" always says why. */
export function adLines(ads: AdFacts, event?: string | null): string[] {
  const subject = event === "promotion" ? "this sale" : "this product";
  if (ads.status === "none") return [`None of their active Meta ads point to ${subject}, so this looks like a quiet change.`];
  if (ads.status === "unavailable") {
    return [`We don't know whether they are advertising ${subject}. ${WHY_NOT_CHECKED[ads.reason ?? "failed"]}`];
  }
  const count = ads.count ?? 1;
  const lines = [
    `${ads.at_least ? "At least " : ""}${count} active Meta ${count === 1 ? "ad points" : "ads point"} to ${subject}${
      ads.since ? `, ${count === 1 ? "running" : "the oldest running"} since ${dayAndMonth(ads.since)}` : ""
    }.`,
  ];
  if (ads.dead_end) {
    lines.push(
      ads.dead_end === "sold_out"
        ? "They are paying to send shoppers to a page with nothing to buy."
        : "They are paying to send shoppers to a page that no longer opens.",
    );
  }
  if (ads.mismatch) lines.push(mismatchLine(ads.mismatch));
  return lines;
}

/** The facts worth a line of their own beside the evidence. */
export function factLines(alert: {
  event?: string | null;
  facts?: AlertFacts | null;
  previous_price?: number | null;
  current_price?: number | null;
  currency?: string | null;
}): string[] {
  const facts = alert.facts ?? {};
  const lines: string[] = facts.ads ? adLines(facts.ads, alert.event) : [];
  lines.push(...offerLines(facts, alert));
  if (facts.page_check === "opened") lines.push("We opened their product page to confirm this.");
  if (facts.page_check === "not_opened") lines.push("Their store wouldn't let us open the product page to double-check.");
  if (facts.stock) {
    lines.push(`Their store showed ${facts.stock.before} left on ${dayAndMonth(facts.stock.since)} and ${facts.stock.now} now.`);
  }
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
  if (alert.event === "removal") {
    lines.push(
      facts.ads?.dead_end === "missing"
        ? "Its page no longer opens. We told you straight away because of the ads, without waiting 48 hours to be sure."
        : "Missing from the store in checks at least 48 hours apart.",
    );
  }
  return lines;
}
