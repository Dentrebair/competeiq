import {
  MAX_PRODUCTS_PER_CHECK,
  handleKey,
  MAX_SPECIFIC_PRODUCTS,
  type MonitoringScope,
  type ScopeMode,
  type ScopeResult,
} from "@/lib/monitoring-scope";

import { productHandle, type ApifyProduct, type BaselineEntry, type CatalogView } from "./signal-evaluation";

/**
 * Turning the owner's choice of products into one Actor run, and that run's dataset
 * back into "the products being monitored".
 *
 * A number means the newest N at the first check, and those same products from then
 * on. Reading "the newest N" every time would swap a product out on every launch and
 * report it as removed. The chosen products are the Baseline rows stamped with the
 * scope's version, so saving a new choice (a new version) starts a fresh pick.
 *
 * Pure functions with no I/O, shared by start_scrape and process_apify_run.
 */

/** Stored on scrape_runs.scope: the choice this run was started with. */
export interface RunScope {
  mode: ScopeMode;
  version: number;
  /** How many products were asked for. Null for the whole store. */
  chosen: number | null;
  /** Set for specific products only. */
  handles: string[];
  /** The store's catalogue, newest first: as it comes, or only the products named. */
  read_by: "names" | "catalogue";
  /** The most products this run could return. */
  read_limit: number;
}

export interface TrackedProduct {
  product_handle: string;
}

/**
 * Chosen products are picked out of the store's list by name, in the scraper. Never read
 * them by their own links: the scraper then marks every one sold out, and stores refuse
 * many of the requests (measured 2026-12-28, ADR-0007).
 *
 * It matches a name anywhere in a product's title, tags or description, so "mug" brings
 * other mugs too. They are dropped here, but they count towards the limit, so it leaves room.
 */
const ROOM_FOR_OTHER_MATCHES = 25;

/**
 * Re-reading a larger set from the catalogue reads a little past its size, because
 * products launched since the pick now sit ahead of it. Fixed rather than growing,
 * so a check never costs much more than the number the owner chose.
 */
const headroom = (count: number) => Math.max(10, Math.ceil(count * 0.2));

/** Shopify serves a catalogue in pages of this many. */
const CATALOGUE_PAGE = 250;

/** The part of the Actor's input that says what to read. */
export interface ReadInput {
  domains: string[];
  maxProducts: number;
  storeKeywords?: string[];
}

export function planRead(
  competitor: { url: string; scope: MonitoringScope; scopeVersion: number },
  tracked: TrackedProduct[],
): { input: ReadInput; scope: RunScope } {
  const { url, scope, scopeVersion: version } = competitor;

  const byName = (handles: string[], chosen: number) => ({
    input: { domains: [url], storeKeywords: handles.map(handleKey), maxProducts: handles.length + ROOM_FOR_OTHER_MATCHES },
    scope: {
      mode: scope.mode,
      version,
      chosen,
      handles: scope.mode === "specific" ? handles : [],
      read_by: "names" as const,
      read_limit: handles.length + ROOM_FOR_OTHER_MATCHES,
    },
  });
  const fromCatalogue = (limit: number, chosen: number | null) => ({
    input: { domains: [url], maxProducts: limit },
    scope: { mode: scope.mode, version, chosen, handles: [], read_by: "catalogue" as const, read_limit: limit },
  });

  if (scope.mode === "specific") return byName(scope.handles, scope.handles.length);
  if (scope.mode === "whole_store") return fromCatalogue(MAX_PRODUCTS_PER_CHECK, null);
  if (tracked.length === 0) return fromCatalogue(scope.limit, scope.limit);
  if (tracked.length <= MAX_SPECIFIC_PRODUCTS) return byName(tracked.map((row) => row.product_handle), scope.limit);
  return fromCatalogue(Math.min(MAX_PRODUCTS_PER_CHECK, tracked.length + headroom(tracked.length)), scope.limit);
}

export interface ScopedRead {
  /** The products this run read that are being monitored. */
  products: ApifyProduct[];
  /** What may be said about launches and removals, or null when nothing may. */
  catalog: CatalogView | null;
  /** Monitored products that are gone from a store that was read in full. */
  removed: string[];
  /** The version to stamp on the products read. Null for a run recorded before scopes existed. */
  version: number | null;
  /** This run is what decided which products are monitored. */
  isPick: boolean;
  /** The store was read to its end, so the count is the store's real one. */
  storeReadInFull: boolean;
  /** For the card. Null for a run recorded before scopes existed. */
  result: ScopeResult | null;
}

export function applyScope(run: RunScope | null, read: ApifyProduct[], baseline: BaselineEntry[]): ScopedRead {
  // Started by an older worker. It read some newest products, so it can compare
  // prices but knows nothing about what joined or left the store.
  if (!run) {
    return { products: read, catalog: null, removed: [], version: null, isPick: false, storeReadInFull: false, result: null };
  }

  const key = (product: ApifyProduct) => {
    const handle = productHandle(product);
    return handle ? handleKey(handle) : null;
  };
  const readKeys = new Set(read.map(key).filter((k): k is string => k !== null));
  const trackedRows = baseline.filter(
    (row): row is BaselineEntry & { product_handle: string } => Boolean(row.product_handle) && row.scope_version === run.version,
  );
  const isPick = trackedRows.length === 0;
  const base = { version: run.version, isPick };

  if (run.mode === "whole_store") {
    // Stopping at the limit, or exactly at the end of a page (the store refused the
    // next one), means the rest of the store was not seen.
    const storeReadInFull = read.length < run.read_limit && read.length % CATALOGUE_PAGE !== 0;
    const gone = trackedRows.map((row) => row.product_handle).filter((handle) => !readKeys.has(handleKey(handle)));
    return {
      ...base,
      products: read,
      catalog: isPick
        ? null
        : {
            tracked: new Set(trackedRows.map((row) => row.product_handle)),
            newestPublished: newest(trackedRows.map((row) => row.published_at)),
            complete: storeReadInFull,
          },
      removed: storeReadInFull ? gone : [],
      storeReadInFull,
      result: {
        mode: run.mode,
        chosen: null,
        monitoring: readKeys.size,
        may_have_more: !storeReadInFull,
        missing: 0,
      },
    };
  }

  const monitored =
    run.mode === "specific"
      ? new Set(run.handles.map(handleKey))
      : isPick
        ? new Set([...readKeys].slice(0, run.chosen ?? undefined))
        : new Set(trackedRows.map((row) => handleKey(row.product_handle)));
  const products = read.filter((product) => {
    const k = key(product);
    return k !== null && monitored.has(k);
  });

  return {
    ...base,
    products,
    catalog: null,
    removed: [],
    storeReadInFull: false,
    result: {
      mode: run.mode,
      chosen: run.chosen,
      monitoring: monitored.size,
      may_have_more: run.mode === "count" && run.chosen !== null && monitored.size >= run.chosen,
      missing: [...monitored].filter((handle) => !readKeys.has(handle)).length,
    },
  };
}

function newest(dates: (string | Date | null | undefined)[]): number | null {
  const times = dates.map((date) => (date ? new Date(date).getTime() : NaN)).filter(Number.isFinite);
  return times.length ? Math.max(...times) : null;
}
