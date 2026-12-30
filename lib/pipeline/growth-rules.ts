import type { AlertEvent, AlertFacts } from "@/lib/alert-events";
import type { SignalType } from "@/lib/signals";

import { productDiscount, regularPrice } from "./product-discount";
import type { RunScope } from "./run-scope";
import {
  productHandle,
  soldOutPct,
  type ApifyProduct,
  type BaselineEntry,
  type CatalogView,
  type CompetitorRef,
  type DetectedChange,
  type Severity,
} from "./signal-evaluation";

/**
 * What counts as news in one check of a competitor's store, and how much it matters
 * (ADR-0008). Compares what was read with the Baseline and applies fixed thresholds.
 *
 * Pure functions, no I/O and no model. The model only writes the words afterwards.
 */

/** A move smaller than this, in either direction, is not a price change. */
const PRICE_MOVE_PCT = 5;
const LARGE_PRICE_MOVE_PCT = 15;

const PROMO_PCT = 10;
const LARGE_PROMO_PCT = 15;
/** On one or two ordinary products, only a discount this deep needs attention. */
const CLEARANCE_PCT = 25;
/** This many products going on sale together is one promotion, not that many alerts. */
const PROMO_GROUP = 3;
/** A sale already reported is news again only when it gets at least this many points deeper. */
const DEEPER_DISCOUNT_PTS = 5;

const MOSTLY_SOLD_OUT_PCT = 50;
/** Sold out again after a restock this many times in 30 days: demand outruns their stock. */
const BESTSELLER_REPEATS = 2;

/** A product must be missing for this long before it is called removed. */
export const REMOVAL_CONFIRM_MS = 48 * 60 * 60 * 1000;

/** Watching this few products means each one was picked because it matters. */
const WATCHLIST_MAX = 10;
/** Per signal, most important first, so a whole-catalogue change cannot flood the feed. */
const MAX_ALERTS_PER_SIGNAL = 10;
const LISTED_PRODUCTS = 5;

/** A promotion another monitored competitor started in the last 48 hours. */
export interface RivalPromo {
  competitor_name: string;
  categories: string[];
}

/** A price cut reported at least 14 days ago, with no higher price read since. */
export interface HeldCut {
  alert_id: number;
  product_handle: string;
  product_title: string | null;
  product_url: string | null;
  currency: string | null;
  previous_price: number;
  current_price: number;
  created_at: Date | string;
}

export interface GrowthInput {
  products: ApifyProduct[];
  /** Empty means this competitor's first check. */
  baseline: BaselineEntry[];
  competitor: CompetitorRef;
  scope: RunScope | null;
  /** What this run may say about launches, null for nothing. */
  catalog: CatalogView | null;
  /** Products confirmed gone (confirmRemovals). */
  removed?: string[];
  /** Times each product sold out in the last 30 days, before this run. */
  sellouts?: ReadonlyMap<string, number>;
  rivalPromos?: RivalPromo[];
  heldCuts?: HeldCut[];
  /** Report only these. Left off, everything. */
  allowedSignals?: SignalType[] | null;
}

export function evaluateGrowth(input: GrowthInput): DetectedChange[] {
  const ctx = context(input);
  const changes = [...priceMoves(ctx), ...heldCuts(ctx), ...launches(ctx), ...removals(ctx), ...promotions(ctx), ...stockMoves(ctx)];
  if (!input.allowedSignals) return changes;
  const allowed = new Set<string>(input.allowedSignals);
  return changes.filter((change) => allowed.has(change.signal_type));
}

/**
 * Which missing products are gone for good. A store under maintenance, or one odd
 * read, drops products for an hour, so the first miss only starts the clock. A manual
 * check a week later confirms it just as well as a daily one.
 */
export function confirmRemovals(
  missing: string[],
  baseline: BaselineEntry[],
  now: Date,
): { confirmed: string[]; newlyMissing: string[] } {
  const since = new Map(baseline.map((row) => [row.product_handle, row.missing_since]));
  const confirmed: string[] = [];
  const newlyMissing: string[] = [];
  for (const handle of missing) {
    const first = since.get(handle);
    if (!first) newlyMissing.push(handle);
    else if (now.getTime() - new Date(first).getTime() >= REMOVAL_CONFIRM_MS) confirmed.push(handle);
  }
  return { confirmed, newlyMissing };
}

// --- Shared ------------------------------------------------------------------

type Known = BaselineEntry & { product_handle: string };

interface Context extends GrowthInput {
  read: { handle: string; product: ApifyProduct }[];
  known: Map<string, Known>;
  soldOutBefore: (handle: string) => number;
  /** Chosen by the owner, or proven to sell faster than the competitor can restock. */
  isKey: (handle: string) => boolean;
}

function context(input: GrowthInput): Context {
  const seen = new Map<string, ApifyProduct>();
  for (const product of input.products) {
    const handle = productHandle(product);
    if (handle && !seen.has(handle)) seen.set(handle, product);
  }
  const { scope } = input;
  // A run recorded before scopes existed read the 5 newest.
  const watchlist = !scope || scope.mode === "specific" || (scope.chosen !== null && scope.chosen <= WATCHLIST_MAX);
  const soldOutBefore = (handle: string) => input.sellouts?.get(handle) ?? 0;
  return {
    ...input,
    read: [...seen].map(([handle, product]) => ({ handle, product })),
    known: new Map(input.baseline.filter((row): row is Known => Boolean(row?.product_handle)).map((row) => [row.product_handle, row])),
    soldOutBefore,
    isKey: (handle) => watchlist || isBestseller(soldOutBefore(handle)),
  };
}

/** Selling out once is a sell-out; every one after it is a repeat. */
const isBestseller = (timesSoldOut: number) => timesSoldOut - 1 >= BESTSELLER_REPEATS;

const numeric = (value: unknown): number | null => {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
};

const round1 = (value: number) => Math.round(value * 10) / 10;

function change(
  ctx: Pick<Context, "competitor">,
  signal_type: DetectedChange["signal_type"],
  event: AlertEvent,
  severity: Severity,
  over: Partial<DetectedChange> & { facts?: AlertFacts } = {},
): DetectedChange {
  return {
    signal_type,
    event,
    severity,
    product_title: null,
    product_handle: null,
    product_url: null,
    currency: null,
    previous_price: null,
    current_price: null,
    delta_pct: null,
    competitor_name: ctx.competitor.name,
    competitor_id: ctx.competitor.id,
    facts: {},
    ...over,
  };
}

const about = (handle: string, product: ApifyProduct) => ({
  product_title: product.title || handle,
  product_handle: handle,
  product_url: product.url || null,
});

// --- Price -------------------------------------------------------------------

/**
 * Moves in the regular price. A sale starting or ending is not one: the promotion rule
 * reports the start, and a sale ending would otherwise read as a price rise.
 */
function priceMoves(ctx: Context): DetectedChange[] {
  const moves: DetectedChange[] = [];
  for (const { handle, product } of ctx.read) {
    const row = ctx.known.get(handle);
    if (!row) continue;

    const now = regularPrice(product);
    const paidNow = numeric(product.priceMin);
    const paidBefore = numeric(row.last_price);
    const before = numeric(row.last_regular_price) ?? regularBefore(row, product);
    if (now === null || paidNow === null || paidBefore === null || before === null || before <= 0) continue;

    const deltaPct = ((now - before) / before) * 100;
    if (Math.abs(deltaPct) < PRICE_MOVE_PCT) continue;
    // A "was" price added above an unchanged price is not a rise: nobody pays more.
    if ((paidNow - paidBefore) * deltaPct <= 0) continue;

    moves.push(
      change(
        ctx,
        "sku_price_change",
        deltaPct > 0 ? "price_rise" : "price_cut",
        Math.abs(deltaPct) >= LARGE_PRICE_MOVE_PCT ? "high" : "medium",
        { ...about(handle, product), currency: product.currency || null, previous_price: before, current_price: now, delta_pct: round1(deltaPct) },
      ),
    );
  }
  moves.sort((a, b) => Math.abs(b.delta_pct ?? 0) - Math.abs(a.delta_pct ?? 0));
  return moves.slice(0, MAX_ALERTS_PER_SIGNAL);
}

/**
 * For rows from before supabase/33, which have no regular price. The price paid was the
 * regular one unless the product was on sale. When that is unknown and it is on sale now,
 * say nothing: this run records the real figure for next time.
 */
function regularBefore(row: Known, product: ApifyProduct): number | null {
  const discount = numeric(row.last_discount_pct);
  const wasOnSale = discount === null ? productDiscount(product) !== null : discount > 0;
  return wasOnSale ? null : numeric(row.last_price);
}

/** Reported once, two weeks after the cut itself: by then it is a new position, not a test. */
function heldCuts(ctx: Context): DetectedChange[] {
  const read = new Map(ctx.read.map(({ handle, product }) => [handle, product]));
  return (ctx.heldCuts ?? []).flatMap((cut) => {
    const product = read.get(cut.product_handle);
    const now = product ? regularPrice(product) : null;
    if (!product || now === null || now > cut.current_price * 1.01) return [];
    return [
      change(ctx, "sku_price_change", "price_cut_held", "medium", {
        ...about(cut.product_handle, product),
        currency: cut.currency,
        previous_price: cut.previous_price,
        current_price: now,
        delta_pct: round1(((now - cut.previous_price) / cut.previous_price) * 100),
        facts: { held_since: new Date(cut.created_at).toISOString() },
        dedupe_key: heldCutKey(cut.alert_id),
      }),
    ];
  });
}

/** Tied to the original cut rather than to a run, so it can only ever be reported once. */
export const heldCutKey = (alertId: number) => `held:${alertId}`;

// --- Catalogue ---------------------------------------------------------------

function launches(ctx: Context): DetectedChange[] {
  const { catalog } = ctx;
  if (!catalog || ctx.known.size === 0) return [];
  const added = ctx.read.filter(({ handle, product }) => !catalog.tracked.has(handle) && isLaunch(product, catalog));
  if (added.length === 0) return [];
  if (added.length === 1) {
    const [{ handle, product }] = added;
    return [
      change(ctx, "catalog_change", "launch", "low", {
        ...about(handle, product),
        currency: product.currency || null,
        current_price: numeric(product.priceMin),
      }),
    ];
  }
  return [
    change(ctx, "catalog_change", "launch", "low", {
      product_title: `${added.length} new products`,
      currency: added[0].product.currency || null,
      facts: {
        product_count: added.length,
        products: added.slice(0, LISTED_PRODUCTS).map(({ handle, product }) => ({
          title: product.title || handle,
          after: numeric(product.priceMin),
        })),
      },
    }),
  ];
}

/**
 * A product not seen before is a launch only if it was published after everything
 * already known. Runs read newest first and can stop early, so an older product can
 * turn up for the first time simply because an earlier run never reached it.
 */
function isLaunch(product: ApifyProduct, view: CatalogView): boolean {
  const published = product.publishedAt ? Date.parse(product.publishedAt) : NaN;
  if (view.newestPublished === null || !Number.isFinite(published)) return view.complete;
  return published > view.newestPublished;
}

/** A bestseller that disappears leaves customers looking for it. Anything else is one line in the weekly digest. */
function removals(ctx: Context): DetectedChange[] {
  const gone = (ctx.removed ?? []).map((handle) => {
    const row = ctx.known.get(handle);
    return { handle, title: row?.product_title || handle, url: row?.product_url ?? null };
  });
  const single = (item: (typeof gone)[number], severity: Severity) =>
    change(ctx, "catalog_change", "removal", severity, {
      product_title: item.title,
      product_handle: item.handle,
      product_url: item.url,
      facts: soldOutFacts(ctx.soldOutBefore(item.handle)),
    });

  const key = gone.filter((item) => ctx.isKey(item.handle)).slice(0, MAX_ALERTS_PER_SIGNAL);
  const rest = gone.filter((item) => !ctx.isKey(item.handle));
  const alerts = key.map((item) => single(item, "high"));
  if (rest.length === 1) alerts.push(single(rest[0], "low"));
  if (rest.length > 1) {
    alerts.push(
      change(ctx, "catalog_change", "removal", "low", {
        product_title: `${rest.length} products removed`,
        facts: { product_count: rest.length, products: rest.slice(0, LISTED_PRODUCTS).map(({ title }) => ({ title })) },
      }),
    );
  }
  return alerts;
}

/**
 * A product whose page is gone while they still pay for ads to it. Told at once, without the
 * 48 hours: those shoppers are arriving now. Once a month at most for the same product.
 */
export function deadAdRemoval(
  competitor: CompetitorRef,
  product: { handle: string; title: string; url: string | null },
  facts: AlertFacts,
  now: Date,
): DetectedChange {
  return change({ competitor }, "catalog_change", "removal", "high", {
    product_title: product.title,
    product_handle: product.handle,
    product_url: product.url,
    facts,
    dedupe_key: `dead-ad:${competitor.id}:${product.handle}:${now.toISOString().slice(0, 7)}`,
  });
}

// --- Promotions --------------------------------------------------------------

/**
 * Sales that just started or got deeper. Three or more products together are one
 * promotion, reported once.
 */
function promotions(ctx: Context): DetectedChange[] {
  const fresh = ctx.read.flatMap(({ handle, product }) => {
    const discount = productDiscount(product);
    if (!discount || discount.pct < PROMO_PCT) return [];
    const row = ctx.known.get(handle);
    if (row && !isNewPromo(discount.pct, row.last_discount_pct)) return [];
    return [{ handle, product, discount, firstSeen: !row }];
  });
  if (fresh.length === 0) return [];
  fresh.sort((a, b) => b.discount.pct - a.discount.pct);

  const heat = (categories: string[]) => rivalsDiscounting(categories, ctx.rivalPromos ?? []);

  if (fresh.length >= PROMO_GROUP) {
    // The middle discount, so one clearance item does not speak for the whole sale.
    const typical = fresh[Math.floor(fresh.length / 2)].discount.pct;
    const categories = commonest(fresh.map(({ product }) => product.productType));
    const also = heat(categories);
    return [
      change(ctx, "promo_discount", "promotion", typical >= LARGE_PROMO_PCT || also.length > 0 ? "high" : "medium", {
        product_title: `${fresh.length} products`,
        product_handles: fresh.map(({ handle }) => handle),
        currency: fresh[0].product.currency || null,
        delta_pct: -Math.round(typical),
        facts: {
          product_count: fresh.length,
          products: fresh.slice(0, LISTED_PRODUCTS).map(({ handle, product, discount }) => ({
            title: product.title || handle,
            before: discount.compareAt,
            after: discount.price,
          })),
          deepest_pct: Math.round(fresh[0].discount.pct),
          ...(categories.length ? { categories } : {}),
          ...(also.length ? { also_discounting: also } : {}),
          ...(fresh.every((item) => item.firstSeen) ? { already_running: true } : {}),
        },
      }),
    ];
  }

  return fresh.map(({ handle, product, discount, firstSeen }) => {
    const categories = commonest([product.productType]);
    const also = heat(categories);
    const severity: Severity =
      also.length > 0
        ? "high"
        : ctx.isKey(handle)
          ? discount.pct >= LARGE_PROMO_PCT
            ? "high"
            : "medium"
          : discount.pct >= CLEARANCE_PCT
            ? "medium"
            : "low";
    return change(ctx, "promo_discount", "promotion", severity, {
      ...about(handle, product),
      currency: product.currency || null,
      previous_price: discount.compareAt,
      current_price: discount.price,
      delta_pct: -Math.round(discount.pct),
      facts: {
        ...(categories.length ? { categories } : {}),
        ...(also.length ? { also_discounting: also } : {}),
        ...(firstSeen ? { already_running: true } : {}),
      },
    });
  });
}

/**
 * `null` is a product whose discount was never recorded: an ongoing sale cannot be
 * told from a new one there, and this run records it, so it stays quiet.
 */
function isNewPromo(discountPct: number, previous: number | string | null | undefined): boolean {
  const before = numeric(previous);
  if (before === null) return false;
  return before < PROMO_PCT || discountPct - before >= DEEPER_DISCOUNT_PTS;
}

/** The store's own product types, most used first. */
function commonest(types: (string | null | undefined)[]): string[] {
  const counts = new Map<string, number>();
  for (const type of types) {
    const name = type?.trim();
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([name]) => name).slice(0, LISTED_PRODUCTS);
}

const words = (category: string) =>
  category
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word && word !== "and")
    .map((word) => (word.length > 3 ? word.replace(/s$/, "") : word));

/** Stores name things differently, so "Coffee" and "Whole Bean Coffee" count as the same category. */
export function sameCategory(a: string, b: string): boolean {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length);
  return short.length > 0 && short.every((word) => long.includes(word));
}

function rivalsDiscounting(categories: string[], rivals: RivalPromo[]): string[] {
  const names = rivals
    .filter((rival) => rival.categories.some((theirs) => categories.some((ours) => sameCategory(ours, theirs))))
    .map((rival) => rival.competitor_name);
  return [...new Set(names)];
}

// --- Stock -------------------------------------------------------------------

/**
 * Selling out, losing half or more of its sizes, or coming back. A single size going
 * is ignored: public data does not say which sizes matter, so the share decides.
 */
function stockMoves(ctx: Context): DetectedChange[] {
  const moves = ctx.read.flatMap(({ handle, product }) => {
    const row = ctx.known.get(handle);
    const now = soldOutPct(product);
    if (!row || now === null) return [];
    const recorded = numeric(row.last_sold_out_pct);
    // Rows from before supabase/33 know only whether the product was in stock at all.
    const before = recorded ?? (row.last_in_stock === true ? 0 : row.last_in_stock === false ? 100 : null);
    if (before === null) return [];

    const times = ctx.soldOutBefore(handle);
    if (now === 100 && before < 100) {
      return [change(ctx, "inventory_status", "sold_out", "high", { ...about(handle, product), facts: soldOutFacts(times + 1) })];
    }
    if (now < 100 && before === 100) {
      return [change(ctx, "inventory_status", "back_in_stock", "low", { ...about(handle, product), facts: soldOutFacts(times) })];
    }
    if (recorded !== null && now >= MOSTLY_SOLD_OUT_PCT && before < MOSTLY_SOLD_OUT_PCT) {
      const sizes = (product.variants ?? []).filter((variant) => typeof variant.available === "boolean");
      return [
        change(ctx, "inventory_status", "partly_sold_out", "high", {
          ...about(handle, product),
          facts: { sizes_out: sizes.filter((variant) => !variant.available).length, sizes_total: sizes.length },
        }),
      ];
    }
    return [];
  });

  const order: AlertEvent[] = ["sold_out", "partly_sold_out", "back_in_stock"];
  const rank = (move: DetectedChange) => order.indexOf(move.event) * 2 + (ctx.isKey(move.product_handle ?? "") ? 0 : 1);
  return moves.sort((a, b) => rank(a) - rank(b)).slice(0, MAX_ALERTS_PER_SIGNAL);
}

function soldOutFacts(times: number): AlertFacts {
  if (times === 0) return {};
  return { times_sold_out_30d: times, ...(isBestseller(times) ? { bestseller: true } : {}) };
}
