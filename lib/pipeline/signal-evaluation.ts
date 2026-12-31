import { productDiscount, regularPrice } from "./product-discount";
import type { AlertEvent, AlertFacts } from "@/lib/alert-events";
import { whatChanged } from "@/lib/alert-facts";
import type { SignalType } from "@/lib/signals";

/**
 * Signal Evaluation: turning one Collection Run into Alerts and a new Baseline.
 *
 * What counts as a change, and how severe it is, is decided in growth-rules.ts
 * (ADR-0008). This file holds the shapes around that: the dataset item, the Baseline
 * and the Alert row. No model is involved: AI writes only when an owner asks (ADR-0015).
 *
 * Ported from WF-02 (ADR-0004). The parity test still pins the Alert row and the plain
 * price rule against WF-02's own code.
 *
 * Pure functions with no I/O, so the worker and the tests share one copy.
 */

/**
 * The fields of a trovevault/shopify-products-scraper dataset item read here.
 *
 * `available` and `fullyOutOfStock` verified against the same real dataset
 * item every other field here was — test/fixtures/apify/deathwish-2026-08-23.json,
 * where both appear at the top level of every product (e.g. `"available":
 * true, "fullyOutOfStock": false`).
 */
export interface ApifyProduct {
  url?: string | null;
  title?: string | null;
  /** Major units: 30 means $30.00. Never divide by 100. */
  priceMin?: unknown;
  priceMax?: unknown;
  /** The highest of any size, so it may not belong with priceMin. Read it through productDiscount. */
  compareAtPrice?: unknown;
  currency?: string | null;
  /** Product-level catalogue availability. */
  available?: boolean;
  /** Present when the actor already computed "every variant is out of stock". */
  fullyOutOfStock?: boolean;
  /** How many units are left across every size. Only when the store shows all of them (scraper-shapes.ts). */
  unitsLeft?: number | null;
  /** Sizes and colours. Verified on a real run (MJZnk7Qe37fB59TAW, 2026-12-28); absent from the August fixture. */
  variants?: ApifyVariant[];
  publishedAt?: string | null;
  /** The store's own category name, like "Coffee". Free text, so stores differ. */
  productType?: string | null;
}

export interface ApifyVariant {
  variantId?: number | string | null;
  title?: string | null;
  sku?: string | null;
  price?: unknown;
  compareAtPrice?: unknown;
  available?: boolean;
  selectedOptions?: Record<string, string> | null;
}

/** A `competitor_products` row as read back. PostgREST can return numerics as strings. */
export interface BaselineEntry {
  product_handle: string | null;
  last_price: number | string | null;
  last_in_stock?: boolean | null;
  /** 0 when it was last seen at full price; null when that was never recorded (supabase/30). */
  last_discount_pct?: number | string | null;
  published_at?: string | Date | null;
  /** The monitoring scope this product was last part of (lib/pipeline/run-scope.ts). */
  scope_version?: number | null;
  product_title?: string | null;
  product_url?: string | null;
  /** The price when not on sale, and how much of the product was sold out (supabase/33). */
  last_regular_price?: number | string | null;
  last_sold_out_pct?: number | string | null;
  /** When it was first missing from a store read in full. Null while it is there. */
  missing_since?: string | Date | null;
}

/** What one run may say about products joining or leaving a store. */
export interface CatalogView {
  /** The products known to be in the store before this run. */
  tracked: ReadonlySet<string>;
  /** When the newest of them was published, in epoch milliseconds. */
  newestPublished: number | null;
  /** False when the run may have stopped before the end of the store. */
  complete: boolean;
}

export interface CompetitorRef {
  id: string;
  name: string;
}

export type EvaluatedSignal =
  | "sku_price_change"
  | "catalog_change"
  | "promo_discount"
  | "inventory_status";
export type Severity = "high" | "medium" | "low";

export interface DetectedChange {
  signal_type: EvaluatedSignal;
  /** What the signal turned out to be. */
  event: AlertEvent;
  /** From fixed thresholds (growth-rules.ts), never from the model. */
  severity: Severity;
  product_title: string | null;
  product_handle: string | null;
  /** Every product it covers, when that is more than one. Used to match ads, and not saved. */
  product_handles?: string[];
  product_url: string | null;
  currency: string | null;
  previous_price: number | null;
  current_price: number | null;
  delta_pct: number | null;
  competitor_name: string;
  competitor_id: string;
  facts: AlertFacts;
  /** Set when a change must be reported once ever, not once per run. */
  dedupe_key?: string;
}

/** The columns of `alerts` that Signal Evaluation decides. */
export interface AlertRow {
  competitor_id: string | null;
  competitor_name: string;
  signal_type: string;
  severity: Severity;
  summary: string;
  impact: string | null;
  recommended_action: string;
  product_title: string | null;
  product_handle: string | null;
  product_url: string | null;
  currency: string | null;
  previous_price: number | null;
  current_price: number | null;
  delta_pct: number | null;
  ai_available: boolean;
  dedupe_key: string;
  event: AlertEvent;
  facts: AlertFacts;
  matched_product: string | null;
  move_channel: string | null;
}

/** A `competitor_products` row to upsert. */
export interface BaselineRow {
  competitor_id: string;
  product_handle: string;
  product_title: string | null;
  product_url: string | null;
  currency: string | null;
  last_price: number | null;
  last_in_stock: boolean | null;
  last_discount_pct: number | null;
  last_regular_price: number | null;
  last_sold_out_pct: number | null;
  published_at: string | null;
  scope_version: number | null;
  last_seen_at: string;
}

const isNumber = (value: unknown): value is number => typeof value === "number";

/** The actor returns no handle, so the slug is taken from the product URL. */
export function productHandle(product: ApifyProduct): string | null {
  return product.url
    ? (product.url.split("/products/").pop() ?? "").split("?")[0].replace(/\/$/, "")
    : null;
}

/** The publish date as given, or null when it is missing or not a date that can be stored. */
export function publishedAt(product: ApifyProduct): string | null {
  return product.publishedAt && Number.isFinite(Date.parse(product.publishedAt)) ? product.publishedAt : null;
}

/**
 * What a competitor's first check found. There is nothing to compare with yet, so
 * without this the owner's first Run Now would answer with silence.
 */
export function firstRunSummary(
  products: ApifyProduct[],
  competitor: CompetitorRef,
  storeReadInFull = true,
): DetectedChange[] {
  if (products.length === 0) return [];

  return [
    {
      signal_type: "catalog_change",
      event: "first_check",
      severity: "low",
      product_title: `Baseline established — ${products.length} product${products.length === 1 ? "" : "s"} tracked`,
      product_handle: null,
      product_url: null,
      currency: null,
      previous_price: null,
      current_price: null,
      delta_pct: null,
      competitor_name: competitor.name,
      competitor_id: competitor.id,
      facts: {
        product_count: products.length,
        products: products
          .filter((product) => product.title)
          .slice(0, 5)
          .map((product) => ({ title: product.title as string })),
        ...(storeReadInFull ? {} : { store_partly_read: true }),
      },
    },
  ];
}

/**
 * Whether a product is in stock, or null when the dataset item carries neither
 * field this reads — see the caveat on ApifyProduct. `fullyOutOfStock` is
 * preferred when present since it is unambiguous about the whole product,
 * whereas a missing `available` could mean "false" or "field not returned".
 */
export function inStockStatus(product: ApifyProduct): boolean | null {
  if (typeof product.fullyOutOfStock === "boolean") return !product.fullyOutOfStock;
  if (typeof product.available === "boolean") return product.available;
  return null;
}

/** How much of a product is sold out, 0 to 100, or null when the store does not say. */
export function soldOutPct(product: ApifyProduct): number | null {
  const inStock = inStockStatus(product);
  if (inStock === false) return 100;
  const sizes = (product.variants ?? []).filter((variant) => typeof variant.available === "boolean");
  if (sizes.length) return Math.round((sizes.filter((v) => !v.available).length / sizes.length) * 1000) / 10;
  return inStock === null ? null : 0;
}

/**
 * `{apify_run_id}:{signal_type}:{product_handle}`, or the event when the alert covers
 * several products. Apify can deliver a completion more than once, and this key is
 * what makes the second insert a no-op.
 */
export function dedupeKey(
  runId: string,
  change: Pick<DetectedChange, "signal_type" | "product_handle" | "event" | "dedupe_key">,
): string {
  return change.dedupe_key ?? [runId || "unknown-run", change.signal_type || "unknown", change.product_handle || change.event].join(":");
}

const toNumber = (value: unknown): number | null =>
  value === undefined || value === "" || value === null ? null : Number(value);

/**
 * The Alert for one change: what was measured, how the rules rate it, and one plain sentence.
 *
 * `impact`, `recommended_action`, `matched_product` and `move_channel` stay empty. A model
 * used to fill them during the check. Now an owner asks for a reading, and it is saved in
 * `alert_analyses`. `ai_available` is true because it means "has a rating": only older
 * alerts, whose rating depended on a model that failed, have it false.
 */
export function alertRow(change: DetectedChange, runId: string): AlertRow {
  return {
    competitor_id: change.competitor_id || null,
    competitor_name: change.competitor_name || "unknown",
    signal_type: change.signal_type || "unknown",
    severity: change.severity,
    summary: whatChanged(change) ?? `${change.product_title ?? "Something in their store"} changed.`,
    impact: null,
    recommended_action: "",
    product_title: change.product_title || null,
    product_handle: change.product_handle || null,
    product_url: change.product_url || null,
    currency: change.currency || null,
    previous_price: toNumber(change.previous_price),
    current_price: toNumber(change.current_price),
    delta_pct: toNumber(change.delta_pct),
    ai_available: true,
    dedupe_key: dedupeKey(runId, change),
    event: change.event,
    facts: change.facts,
    matched_product: null,
    move_channel: null,
  };
}

export interface BaselineOptions {
  /** The Baseline before this run. */
  previous?: BaselineEntry[];
  /** The signals this run was asked to check. Left off, all of them. */
  allowedSignals?: SignalType[] | null;
  /** The monitoring scope to stamp on a product. Null leaves its current one alone. */
  scopeVersion?: (handle: string) => number | null;
  /** Products whose stock could not be believed this time, so what was known before stands. */
  holdStock?: ReadonlySet<string>;
}

/**
 * The Baseline after this run: one row per product handle, first occurrence wins.
 *
 * A signal the operator left out of a Run Now keeps its previous value, so its next
 * change is still found. Moving it silently would mean nobody was ever told.
 */
export function baselineRows(
  products: ApifyProduct[],
  competitorId: string,
  now: Date,
  { previous = [], allowedSignals = null, scopeVersion = () => null, holdStock = new Set() }: BaselineOptions = {},
): BaselineRow[] {
  const seen = new Set<string>();
  const rows: BaselineRow[] = [];
  const before = new Map(previous.map((row) => [row.product_handle, row]));

  for (const product of products) {
    const handle = productHandle(product);
    if (!handle || seen.has(handle)) continue;
    seen.add(handle);

    const known = before.get(handle);
    const checked = (signal: SignalType) => !known || !allowedSignals || allowedSignals.includes(signal);
    const discount = productDiscount(product);
    const stockRead = checked("inventory_status") && !(known && holdStock.has(handle));

    rows.push({
      competitor_id: competitorId,
      product_handle: handle,
      product_title: product.title || null,
      product_url: product.url || null,
      currency: product.currency || null,
      last_price: checked("sku_price_change")
        ? isNumber(product.priceMin)
          ? product.priceMin
          : null
        : toNumber(known?.last_price),
      last_in_stock: stockRead ? inStockStatus(product) : (known?.last_in_stock ?? null),
      last_discount_pct: checked("promo_discount")
        ? Math.round((discount?.pct ?? 0) * 10) / 10
        : toNumber(known?.last_discount_pct),
      last_regular_price: checked("sku_price_change") ? regularPrice(product) : toNumber(known?.last_regular_price),
      last_sold_out_pct: stockRead ? soldOutPct(product) : toNumber(known?.last_sold_out_pct),
      published_at: publishedAt(product),
      scope_version: scopeVersion(handle),
      last_seen_at: now.toISOString(),
    });
  }

  return rows;
}
