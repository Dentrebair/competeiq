import { Pool } from "pg";

import { requireEnv } from "@/lib/env";
import { logError } from "./log";
import { databaseConnection } from "@/lib/queue/connection";
import type { AlertRow, BaselineEntry, BaselineRow } from "@/lib/pipeline/signal-evaluation";
import type { BaselineHistoryRow } from "@/lib/pipeline/baseline-history";
import type { HeldCut, RivalPromo } from "@/lib/pipeline/growth-rules";
import type { ObservationRow } from "@/lib/pipeline/product-observations";
import type { RunScope, TrackedProduct } from "@/lib/pipeline/run-scope";
import { scopeFromColumns, type MonitoringScope, type ScopeColumns } from "@/lib/monitoring-scope";
import type { DigestAlertInput, BrandProfileInput } from "@/lib/pipeline/digest-request";
import type { ObservedProduct } from "@/lib/blueprint/catalogue";
import type { BlueprintReport } from "@/lib/blueprint/report";
import type { RunSummary } from "@/lib/pipeline/run-summary";
import type { ModelUse } from "@/lib/model-cost";
import type { AgentRun, DigestPattern, ModelUsage, PriorityAction } from "@/lib/types/database";

/**
 * The worker's own connection to Postgres, as the scoped `pipeline_worker`
 * role (supabase/07-pipeline-worker.sql). Separate pool from the one
 * worker/worker.ts opens for pg-boss/heartbeat — handlers are not handed that
 * pool today, and a lazy singleton here is simpler than threading one through.
 */
let pool: Pool | null = null;

export function getPipelineDb(): Pool {
  pool ??= new Pool({
    ...databaseConnection(requireEnv("PIPELINE_WORKER_DATABASE_URL")),
    application_name: "competeiq-worker-handlers",
    max: 4,
  });
  return pool;
}

export interface CompetitorRow {
  id: string;
  name: string;
}

export interface ScrapeTargetRow {
  id: string;
  name: string;
  url: string;
  /** Which products the owner chose to monitor (supabase/30). */
  scope: MonitoringScope;
  scopeVersion: number;
  /** Whether a scheduled check may run. Off unless the owner switched it on (supabase/32). */
  autoCheck: boolean;
}

/** What start_scrape needs to build the Actor input: the store, and which of its products to read. */
export async function getScrapeTarget(competitorId: string): Promise<ScrapeTargetRow | null> {
  const db = getPipelineDb();
  const { rows } = await db.query<
    { id: string; name: string; url: string; scope_version: number; auto_check: boolean } & ScopeColumns
  >(
    // Not for a brand whose pilot has ended (supabase/36).
    `select c.id, c.name, c.url, c.scope_mode, c.scope_limit, c.scope_handles, c.scope_version, c.auto_check
       from public.competitors c join public.brands b on b.id = c.brand_id and b.active
      where c.id = $1 and c.active`,
    [competitorId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    url: row.url,
    scope: scopeFromColumns(row),
    scopeVersion: row.scope_version,
    autoCheck: row.auto_check,
  };
}

/** The products picked by the first run of the current choice. Empty when that has not happened yet. */
export async function getTrackedProducts(competitorId: string, scopeVersion: number): Promise<TrackedProduct[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<TrackedProduct>(
    `select product_handle from public.competitor_products
      where competitor_id = $1 and scope_version = $2
      order by published_at desc nulls last, product_handle`,
    [competitorId, scopeVersion],
  );
  return rows;
}

export interface CompetitorForRunRow extends CompetitorRow {
  brandId: string;
  /** The signals picked for this Run Now, or null when none were: a scheduled or first check. */
  requestedSignals: string[] | null;
  /** Switched on for this competitor. A run with no selection of its own reports only these. */
  enabledSignals: string[];
  /** The choice of products this run was started with. Null on runs started before supabase/30. */
  scope: RunScope | null;
}

/**
 * The competitor a run belongs to, from the worker's own record (08, written
 * by start_scrape when it started the run) — never from the webhook body
 * (ADR-0005). Also carries the signal selection Run Now's picker made for
 * this run (supabase/16), for the same reason: it has to survive until this
 * exact lookup, since the webhook payload that triggers it carries nothing
 * but the run ID.
 */
export async function getCompetitorForRun(runId: string): Promise<CompetitorForRunRow | null> {
  const db = getPipelineDb();
  const { rows } = await db.query<
    CompetitorRow & { brand_id: string; requested_signals: string[] | null; enabled_signals: string[]; scope: RunScope | null }
  >(
    `select c.id, c.name, c.brand_id, sr.requested_signals, sr.scope,
            array(select sc.signal_type from public.signal_configs sc
                   where sc.competitor_id = c.id and sc.enabled) as enabled_signals
       from public.scrape_runs sr
       join public.competitors c on c.id = sr.competitor_id
      where sr.run_id = $1`,
    [runId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    brandId: row.brand_id,
    requestedSignals: row.requested_signals,
    enabledSignals: row.enabled_signals,
    scope: row.scope,
  };
}

/**
 * Written by start_scrape the moment it starts an Apify run. `retryCount` is
 * pg-boss's own count of how many times the start_scrape job was retried
 * before this attempt succeeded (Job.retryCount, read by the handler) — 0
 * for a run that started on the first try.
 */
export async function recordScrapeRun(
  runId: string,
  competitorId: string,
  requestedSignals?: string[],
  retryCount?: number,
  scope?: RunScope,
): Promise<void> {
  const db = getPipelineDb();
  await db.query(
    `insert into public.scrape_runs (run_id, competitor_id, requested_signals, retry_count, scope)
     values ($1, $2, $3, $4, $5::jsonb)
     on conflict (run_id) do nothing`,
    [runId, competitorId, requestedSignals ?? null, retryCount ?? 0, scope ? JSON.stringify(scope) : null],
  );
}

export type ScrapeRunStatus = "running" | "processing" | "succeeded" | "failed";

/**
 * Progress the run's status so the UI (Realtime on scrape_runs) can show what
 * "Run Now" is doing. `error` is only meaningful for 'failed' — cleared
 * otherwise so a retry's success doesn't leave a stale message behind.
 *
 * `datasetId` is only ever passed on 'succeeded' (process_apify_run already
 * has it in hand from fetching the run) — persisted so "what did this run
 * actually see" doesn't require Apify to still have the run around later.
 *
 * `completed_at` is set exactly once, only on a terminal status
 * (succeeded/failed) — never on 'processing', so it stays a clean "when did
 * this actually finish" value distinct from `updated_at`, which moves on
 * every intermediate step too.
 */
/**
 * `apifyStatus`, when given, is Apify's own literal terminal word (or one of
 * the two synthetic values for a failure Apify never confirmed —
 * UNREACHABLE, HUNG) — see supabase/18 and lib/types/database.ts. Left
 * unset for a failure that happened after Apify itself succeeded (empty
 * dataset, model errors): that fault is ours, not Apify's.
 */
/** What a run collected (supabase/27), written before the run is marked succeeded so the card has it at once. */
export async function recordRunCollected(runId: string, collected: object): Promise<void> {
  const db = getPipelineDb();
  await db.query(`update public.scrape_runs set collected = $2::jsonb where run_id = $1`, [runId, JSON.stringify(collected)]);
}

export async function updateScrapeRunStatus(
  runId: string,
  status: ScrapeRunStatus,
  error?: string,
  datasetId?: string,
  apifyStatus?: string,
): Promise<void> {
  const db = getPipelineDb();
  const terminal = status === "succeeded" || status === "failed";
  const result = await db.query(
    `update public.scrape_runs
        set status = $2,
            error = $3,
            dataset_id = coalesce($4, dataset_id),
            apify_status = coalesce($6, apify_status),
            completed_at = case when $5 then now() else completed_at end,
            updated_at = now()
      where run_id = $1`,
    [runId, status, error ?? null, datasetId ?? null, terminal, apifyStatus ?? null],
  );

  // An update that matches no row reports success to Postgres, whether the row is
  // missing or row-level security is silently filtering it out. The latter is how
  // every status write once went nowhere while runs looked stuck, so say so loudly.
  if (result.rowCount === 0) {
    logError("scrape_run_update_matched_no_row", new Error(`No scrape_runs row updated for ${runId}`), {
      runId,
      status,
    });
  }
}

/**
 * An UPDATE that matches no row reports success to Postgres, whether the row is
 * gone or row-level security is silently filtering it. Say so rather than let a
 * briefing sit "generating" with nothing in the logs.
 */
function warnIfNoRowMatched(rowCount: number | null, operation: string, id: string): void {
  if (rowCount === 0) {
    logError(`${operation}_matched_no_row`, new Error(`No row was updated for ${id}`), { id });
  }
}

export interface StaleRunRow {
  run_id: string;
  competitor_id: string;
}

/**
 * Rows stuck in running/processing well past how long a real run has ever
 * taken (worker/handlers/sweep-stale-runs.ts) — the case where a lost
 * completion webhook never got resolved. `olderThanMinutes` is deliberately
 * small: real runs finish in seconds, so there is no "still legitimately
 * working" case this threshold needs to protect against.
 */
export async function getStaleRuns(olderThanMinutes: number): Promise<StaleRunRow[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<StaleRunRow>(
    `select run_id, competitor_id
       from public.scrape_runs
      where status in ('running', 'processing')
        and started_at < now() - make_interval(mins => $1)`,
    [olderThanMinutes],
  );
  return rows;
}

/** The Baseline as it stood before this run. Empty means the competitor's first run. */
export async function getBaseline(competitorId: string): Promise<BaselineEntry[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<BaselineEntry>(
    `select product_handle, product_title, product_url, last_price, last_regular_price, last_in_stock,
            last_sold_out_pct, last_discount_pct, published_at, scope_version, missing_since
       from public.competitor_products
      where competitor_id = $1`,
    [competitorId],
  );
  return rows;
}

/** How many times each product went from in stock to sold out in the last 30 days, this run left out. */
export async function getSellouts(competitorId: string, runId: string): Promise<Map<string, number>> {
  const db = getPipelineDb();
  const { rows } = await db.query<{ product_handle: string; times: number }>(
    `select product_handle, count(*)::int as times
       from (select product_handle, in_stock,
                    lag(in_stock) over (partition by product_handle order by observed_at, id) as was_in_stock
               from public.product_observations
              where competitor_id = $1 and run_id <> $2
                and in_stock is not null and observed_at > now() - interval '30 days') seen
      where was_in_stock and not in_stock
      group by product_handle`,
    [competitorId, runId],
  );
  return new Map(rows.map((row) => [row.product_handle, row.times]));
}

/** Promotions the same brand's other competitors started in the last 48 hours. */
export async function getRivalPromos(competitorId: string): Promise<RivalPromo[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<RivalPromo>(
    `select a.competitor_name, a.facts->'categories' as categories
       from public.alerts a
      where a.event = 'promotion' and a.competitor_id <> $1
        and a.brand_id = (select c.brand_id from public.competitors c where c.id = $1)
        and a.created_at > now() - interval '48 hours'
        and jsonb_typeof(a.facts->'categories') = 'array'
        -- On sale the first time we looked: it may have started weeks ago.
        and not coalesce((a.facts->>'already_running')::boolean, false)`,
    [competitorId],
  );
  return rows;
}

/**
 * Price cuts reported 14 to 60 days ago that no later reading contradicts, and that
 * have not been reported as lasting yet. A newer cut on the same product starts its own
 * 14 days instead.
 */
export async function getHeldCuts(competitorId: string): Promise<HeldCut[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<Record<keyof HeldCut, never>>(
    `select a.id as alert_id, a.product_handle, a.product_title, a.product_url, a.currency,
            a.previous_price, a.current_price, a.created_at
       from public.alerts a
      where a.competitor_id = $1 and a.event = 'price_cut' and a.product_handle is not null
        and a.previous_price > 0 and a.current_price is not null
        and a.created_at <= now() - interval '14 days' and a.created_at > now() - interval '60 days'
        and not exists (select 1 from public.alerts held where held.dedupe_key = 'held:' || a.id)
        and not exists (select 1 from public.alerts newer
                         where newer.competitor_id = a.competitor_id and newer.product_handle = a.product_handle
                           and newer.event = 'price_cut' and newer.created_at > a.created_at)
        and not exists (select 1 from public.product_observations o
                         where o.competitor_id = a.competitor_id and o.product_handle = a.product_handle
                           and o.observed_at > a.created_at and o.price_min > a.current_price * 1.01)`,
    [competitorId],
  );
  // node-postgres returns bigint and numeric as strings.
  return rows.map((row) => ({
    ...(row as unknown as HeldCut),
    alert_id: Number(row.alert_id),
    previous_price: Number(row.previous_price),
    current_price: Number(row.current_price),
  }));
}

export interface PersistRunParams {
  runId: string;
  competitorId: string;
  /** The alert rows Signal Evaluation decides, plus the model's business-impact score (supabase/26). */
  alerts: (AlertRow & { impact_score?: number | null })[];
  baseline: BaselineRow[];
  baselineHistory: BaselineHistoryRow[];
  /** What this run read about each product, kept for good (supabase/30). */
  observations?: ObservationRow[];
  /** Products gone from a store monitored in full. They leave the monitored set, so they are reported once. */
  removed?: { scopeVersion: number; handles: string[] };
  /** Products not found for the first time. Reported only if they stay missing (confirmRemovals). */
  newlyMissing?: string[];
}

/**
 * One transaction: Alerts, Baseline, Baseline History, and clearing the
 * signal configs' error for this run (ADR: an Alert and its Baseline update
 * must commit together, or partial processing corrupts later diffs).
 *
 * Idempotent: a duplicate run (late webhook after the delayed check already
 * processed it) hits the `dedupe_key` unique index and inserts nothing new.
 * The Baseline upsert is naturally idempotent — writing the same values twice
 * is a no-op in effect. Baseline History is NOT deduped by design: a genuine
 * second processing of the same run would double-record it, but the
 * `process_apify_run` queue policy (`exclusive`) and singletonKey on runId
 * are what actually prevent that, not this function.
 *
 * Products are written as one statement per table, not one per row: a run can read
 * 500 of them, and a round trip each would hold the transaction open for minutes.
 */
export async function persistProcessedRun({
  competitorId,
  alerts,
  baseline,
  baselineHistory,
  observations = [],
  removed,
  newlyMissing = [],
}: PersistRunParams): Promise<void> {
  const db = getPipelineDb();
  const client = await db.connect();

  try {
    await client.query("begin");

    for (const alert of alerts) {
      await client.query(
        `insert into public.alerts (
           workflow, competitor_id, competitor_name, signal_type, severity,
           summary, impact, recommended_action, product_title, product_handle,
           product_url, currency, previous_price, current_price, delta_pct,
           ai_available, dedupe_key, impact_score, event, facts, matched_product, move_channel, brand_id
         ) values (
           'worker', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
           $18, $19::jsonb, $20, $21, (select c.brand_id from public.competitors c where c.id = $1)
         )
         on conflict (dedupe_key) do nothing`,
        [
          alert.competitor_id,
          alert.competitor_name,
          alert.signal_type,
          alert.severity,
          alert.summary,
          alert.impact,
          alert.recommended_action,
          alert.product_title,
          alert.product_handle,
          alert.product_url,
          alert.currency,
          alert.previous_price,
          alert.current_price,
          alert.delta_pct,
          alert.ai_available,
          alert.dedupe_key,
          alert.impact_score ?? null,
          alert.event,
          JSON.stringify(alert.facts),
          alert.matched_product,
          alert.move_channel,
        ],
      );
    }

    if (baseline.length > 0) {
      await client.query(
        `insert into public.competitor_products (
           competitor_id, product_handle, product_title, product_url, currency,
           last_price, last_regular_price, last_in_stock, last_sold_out_pct, last_discount_pct,
           published_at, scope_version, last_seen_at
         )
         select competitor_id, product_handle, product_title, product_url, currency,
                last_price, last_regular_price, last_in_stock, last_sold_out_pct, last_discount_pct,
                published_at, scope_version, last_seen_at
           from jsonb_to_recordset($1::jsonb) as r(
             competitor_id uuid, product_handle text, product_title text, product_url text, currency text,
             last_price numeric, last_regular_price numeric, last_in_stock boolean, last_sold_out_pct numeric,
             last_discount_pct numeric, published_at timestamptz, scope_version integer, last_seen_at timestamptz)
         on conflict (competitor_id, product_handle) do update set
           product_title     = excluded.product_title,
           product_url       = excluded.product_url,
           currency          = excluded.currency,
           last_price        = excluded.last_price,
           last_regular_price = excluded.last_regular_price,
           last_in_stock     = excluded.last_in_stock,
           last_sold_out_pct = excluded.last_sold_out_pct,
           last_discount_pct = excluded.last_discount_pct,
           missing_since     = null,
           published_at      = coalesce(excluded.published_at, public.competitor_products.published_at),
           -- greatest() skips nulls. A run started under an earlier choice, processed late,
           -- must not pull a product out of the current one.
           scope_version     = greatest(excluded.scope_version, public.competitor_products.scope_version),
           last_seen_at      = excluded.last_seen_at`,
        [JSON.stringify(baseline)],
      );
    }

    if (removed && removed.handles.length > 0) {
      await client.query(
        `update public.competitor_products set scope_version = null
          where competitor_id = $1 and scope_version = $2 and product_handle = any($3)`,
        [competitorId, removed.scopeVersion, removed.handles],
      );
    }

    if (newlyMissing.length > 0) {
      await client.query(
        `update public.competitor_products set missing_since = now()
          where competitor_id = $1 and product_handle = any($2) and missing_since is null`,
        [competitorId, newlyMissing],
      );
    }

    if (baselineHistory.length > 0) {
      await client.query(
        `insert into public.baseline_history (
           run_id, competitor_id, product_handle, was_new, previous_price, current_price
         )
         select run_id, competitor_id, product_handle, was_new, previous_price, current_price
           from jsonb_to_recordset($1::jsonb) as r(
             run_id text, competitor_id uuid, product_handle text, was_new boolean,
             previous_price numeric, current_price numeric)`,
        [JSON.stringify(baselineHistory)],
      );
    }

    if (observations.length > 0) {
      await client.query(
        `insert into public.product_observations (
           competitor_id, run_id, product_handle, product_title, currency, price_min, price_max,
           compare_at_price, discount_pct, in_stock, variants, published_at, product_type, brand_id
         )
         select r.competitor_id, r.run_id, r.product_handle, r.product_title, r.currency, r.price_min, r.price_max,
                r.compare_at_price, r.discount_pct, r.in_stock, r.variants, r.published_at, r.product_type, c.brand_id
           from jsonb_to_recordset($1::jsonb) as r(
             competitor_id uuid, run_id text, product_handle text, product_title text, currency text,
             price_min numeric, price_max numeric, compare_at_price numeric, discount_pct numeric,
             in_stock boolean, variants jsonb, published_at timestamptz, product_type text)
           join public.competitors c on c.id = r.competitor_id
         on conflict (run_id, product_handle) do nothing`,
        [JSON.stringify(observations)],
      );
    }

    // Every enabled signal for this competitor was checked in this run.
    await client.query(
      `update public.signal_configs
          set last_run_at = now(), last_checked_at = now(), last_error = null
        where competitor_id = $1`,
      [competitorId],
    );

    // Signals that generated alerts actually changed.
    const changedSignalTypes = [...new Set(alerts.filter((a) => a.event !== "price_cut_held").map((a) => a.signal_type))];
    if (changedSignalTypes.length > 0) {
      await client.query(
        // Recounted from alerts, not incremented: an incrementing counter has
        // no way to age out, so "30d" would quietly become "ever". Runs after
        // this run's inserts in the same transaction, so it includes them.
        `update public.signal_configs sc
            set last_change_at = now(),
                change_count_30d = (
                  select count(*)::int
                    from public.alerts a
                   where a.competitor_id = sc.competitor_id
                     and a.signal_type = sc.signal_type
                     and a.created_at > now() - interval '30 days'
                )
          where sc.competitor_id = $1 and sc.signal_type = any($2)`,
        [competitorId, changedSignalTypes],
      );
    }

    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * The latest pre-Apify check of this competitor's site (supabase/22), kept so
 * the operator can see *why* a store is not being scraped. Overwritten on every
 * check: only the current verdict matters, and scrape_runs holds the history.
 */
export async function upsertCompetitorCompat(
  competitorId: string,
  compat: { status: string; reasons: string[]; evidence?: object | null },
): Promise<void> {
  const db = getPipelineDb();
  await db.query(
    `insert into public.competitor_compat (competitor_id, status, reasons, evidence, checked_at)
     values ($1, $2, $3::jsonb, $4::jsonb, now())
     on conflict (competitor_id) do update
       set status = excluded.status, reasons = excluded.reasons, checked_at = excluded.checked_at,
           -- A check that could not measure the feed (blocked, or our network failed) must
           -- not erase what an earlier check did measure.
           evidence = coalesce(excluded.evidence, public.competitor_compat.evidence)`,
    [competitorId, compat.status, JSON.stringify(compat.reasons), compat.evidence ? JSON.stringify(compat.evidence) : null],
  );
}

/** Written on a failed run so the operator sees why a competitor went quiet. */
export async function recordRunError(competitorId: string, message: string): Promise<void> {
  const db = getPipelineDb();
  await db.query(
    `update public.signal_configs set last_error = $2 where competitor_id = $1`,
    [competitorId, message],
  );
}

export interface DigestLockRow {
  id: string;
  brand_id: string;
}

/** The lock row the app's requestDigest() already inserted. Null if it's not (or no longer) 'generating'. */
export async function getDigestLock(digestId: string): Promise<DigestLockRow | null> {
  const db = getPipelineDb();
  const { rows } = await db.query<DigestLockRow>(
    `select id, brand_id from public.digests where id = $1 and status = 'generating'`,
    [digestId],
  );
  return rows[0] ?? null;
}

export interface BriefingNewsRow {
  brand_id: string;
  important: number;
}

/**
 * The brands a briefing may be written for without anyone asking: those with a competitor
 * on automatic checks. `important` counts what needs attention and arrived in the last day
 * and after that brand's last briefing. Automatic checks are off by default, so by default
 * there are none.
 */
export async function getBriefingNews(): Promise<BriefingNewsRow[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<BriefingNewsRow>(
    `select b.id as brand_id,
            (select count(*)::int from public.alerts a
              where a.brand_id = b.id and not a.is_read and a.event is distinct from 'price_cut_held'
                and (lower(a.severity) in ('critical', 'high', 'medium') or not a.ai_available)
                and a.created_at > greatest(
                  now() - interval '24 hours',
                  (select max(d.generated_at) from public.digests d where d.brand_id = b.id and d.status = 'ready'))) as important
       from public.brands b
      where b.active
        and exists (select 1 from public.competitors c where c.brand_id = b.id and c.active and c.auto_check)
      order by b.id`,
  );
  return rows;
}

/** Take a brand's one-briefing-at-a-time lock. Null when its briefing is already being written. */
export async function takeDigestLock(brandId: string): Promise<string | null> {
  const db = getPipelineDb();
  await db.query("select public.reap_stale_digests()");
  const { rows } = await db.query<{ id: string }>(
    // The unique index covers only rows in 'generating', so its predicate has to be named.
    `insert into public.digests (status, brand_id) values ('generating', $1)
     on conflict (brand_id) where status = 'generating' do nothing
     returning id`,
    [brandId],
  );
  return rows[0]?.id ?? null;
}

/** Every alert the brand has not read — WF-03 never filtered by a time window either (docs/n8n-claude-calls.md § 2). */
export async function getUnreadAlertsForDigest(brandId: string): Promise<DigestAlertInput[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<DigestAlertInput>(
    `select id, competitor_name, signal_type, event, severity, summary, impact, recommended_action,
            matched_product, created_at
       from public.alerts
      where is_read = false and brand_id = $1
      order by created_at desc`,
    [brandId],
  );
  return rows;
}

/** All of the brand's monitored competitors, not just the ones with alerts — quiet_competitors needs the full roster. */
export async function getActiveCompetitorNames(brandId: string): Promise<string[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<{ name: string }>(
    `select name from public.competitors where active and brand_id = $1 order by name`,
    [brandId],
  );
  return rows.map((row) => row.name);
}

/** Null until onboarding has run — callers can then generalise rather than inventing brand context. */
export async function getBrandProfile(brandId: string): Promise<BrandProfileInput | null> {
  const db = getPipelineDb();
  const { rows } = await db.query<BrandProfileInput>(
    `select p.*, coalesce(
        (select json_agg(json_build_object('channel', r.channel, 'rule_text', r.rule_text) order by r.created_at)
           from public.brand_rules r where r.brand_id = p.brand_id), '[]'::json) as rules
       from public.brand_profile p where p.brand_id = $1`,
    [brandId],
  );
  return rows[0] ?? null;
}

/**
 * Where the brand's previous digest's window ended, so consecutive digests don't gap
 * or overlap in their reported period. Null on the first digest ever.
 */
export async function getLastReadyDigestPeriodEnd(brandId: string): Promise<Date | null> {
  const db = getPipelineDb();
  const { rows } = await db.query<{ period_end: string | null }>(
    `select period_end from public.digests
      where status = 'ready' and period_end is not null and brand_id = $1
      order by generated_at desc nulls last
      limit 1`,
    [brandId],
  );
  return rows[0]?.period_end ? new Date(rows[0].period_end) : null;
}

export interface WriteDigestReadyParams {
  digestId: string;
  headline: string;
  /** Null when the only action offered was one the owner has ruled out. */
  priorityAction: PriorityAction | null;
  patterns: DigestPattern[];
  quietCompetitors: string[];
  alertIds: number[];
  periodStart: Date;
  periodEnd: Date;
  modelUsage: ModelUsage;
}

/** `where status = 'generating'` matches WF-03's own PATCH — updates the lock row, never inserts a new one. */
export async function writeDigestReady(params: WriteDigestReadyParams): Promise<void> {
  const db = getPipelineDb();
  const result = await db.query(
    `update public.digests set
       status = 'ready',
       headline = $2,
       priority_action = $3,
       patterns = $4,
       quiet_competitors = $5,
       alert_ids = $6,
       alert_count = $7,
       period_start = $8,
       period_end = $9,
       model_usage = $10,
       generated_at = now()
     where id = $1 and status = 'generating'`,
    [
      params.digestId,
      params.headline,
      JSON.stringify(params.priorityAction),
      JSON.stringify(params.patterns),
      params.quietCompetitors,
      params.alertIds,
      params.alertIds.length,
      params.periodStart.toISOString(),
      params.periodEnd.toISOString(),
      JSON.stringify(params.modelUsage),
    ],
  );
  warnIfNoRowMatched(result.rowCount, "write_digest_ready", params.digestId);
}

/**
 * Terminal, not retried (mirrors WF-03: "still PATCH the row — set
 * status='failed'... leaving it at 'generating' is the one outcome to avoid").
 */
export async function writeDigestFailure(digestId: string, message: string): Promise<void> {
  const db = getPipelineDb();
  const result = await db.query(
    `update public.digests set status = 'failed', error = $2 where id = $1 and status = 'generating'`,
    [digestId, message],
  );
  warnIfNoRowMatched(result.rowCount, "write_digest_failure", digestId);
}

/** The brand a Blueprint is for, while it is still waiting to be built. Null once it is not. */
export async function getWaitingBlueprintBrand(blueprintId: string): Promise<string | null> {
  const { rows } = await getPipelineDb().query<{ brand_id: string }>(
    "select brand_id from public.blueprints where id = $1 and status = 'generating'",
    [blueprintId],
  );
  return rows[0]?.brand_id ?? null;
}

export interface BlueprintRival {
  id: string;
  name: string;
  url: string;
  /** The pre-check's verdict on the store, when there is one. */
  compat: string | null;
  /** Whether any check was ever started. */
  tried: boolean;
  /** The last check that read products. Null when none has. */
  checked_at: Date | null;
  collected: RunSummary | null;
  currency: string | null;
  products: ObservedProduct[];
}

/** The competitors a brand follows, each with what its last successful check read. Starts nothing. */
export async function getBlueprintRivals(brandId: string, limit: number): Promise<BlueprintRival[]> {
  const { rows } = await getPipelineDb().query<BlueprintRival>(
    `select c.id, c.name, c.url, compat.status as compat,
            exists (select 1 from public.scrape_runs any_run where any_run.competitor_id = c.id) as tried,
            coalesce(r.completed_at, r.started_at) as checked_at, r.collected,
            (select mode() within group (order by o.currency) from public.product_observations o where o.run_id = r.run_id) as currency,
            coalesce((select json_agg(json_build_object(
                        'product_handle', o.product_handle, 'product_title', o.product_title, 'product_type', o.product_type,
                        'price_min', o.price_min, 'discount_pct', o.discount_pct, 'in_stock', o.in_stock,
                        'published_at', o.published_at) order by o.id)
                        from public.product_observations o where o.run_id = r.run_id), '[]'::json) as products
       from public.competitors c
       left join public.competitor_compat compat on compat.competitor_id = c.id
       left join lateral (
              select sr.run_id, sr.started_at, sr.completed_at, sr.collected
                from public.scrape_runs sr
               where sr.competitor_id = c.id and sr.status = 'succeeded'
                 and exists (select 1 from public.product_observations o where o.run_id = sr.run_id)
               order by sr.started_at desc
               limit 1) r on true
      where c.active and c.brand_id = $1
      order by c.name
      limit $2`,
    [brandId, limit],
  );
  return rows;
}

export async function writeBlueprintReady(blueprintId: string, report: BlueprintReport): Promise<void> {
  const { rowCount } = await getPipelineDb().query(
    `update public.blueprints set status = 'ready', report = $2::jsonb, error = null, generated_at = now()
      where id = $1 and status = 'generating'`,
    [blueprintId, JSON.stringify(report)],
  );
  warnIfNoRowMatched(rowCount, "write_blueprint_ready", blueprintId);
}

export async function writeBlueprintFailure(blueprintId: string, message: string): Promise<void> {
  const { rowCount } = await getPipelineDb().query(
    "update public.blueprints set status = 'failed', error = $2 where id = $1 and status = 'generating'",
    [blueprintId, message],
  );
  warnIfNoRowMatched(rowCount, "write_blueprint_failure", blueprintId);
}

/** What sorting the products into categories cost. It counts towards the same daily limit as drafts. */
export async function recordGroupingRun(
  blueprintId: string,
  run: Pick<AgentRun, "model" | "outcome" | "tokens_in" | "tokens_out" | "cost_usd" | "latency_ms">,
): Promise<void> {
  await getPipelineDb().query(
    `insert into public.agent_runs (brand_id, trigger_type, blueprint_id, purpose, model, outcome, tokens_in, tokens_out, cost_usd, latency_ms)
     values ((select b.brand_id from public.blueprints b where b.id = $1), 'blueprint', $1, 'product_groups', $2, $3, $4, $5, $6, $7)`,
    [blueprintId, run.model, run.outcome, run.tokens_in, run.tokens_out, run.cost_usd, run.latency_ms],
  );
}

/**
 * What one Apify run cost, by Apify's own count (`usageTotalUsd` on the run). Once per run:
 * a job that is retried must not charge it twice.
 */
export async function recordCheckCost(runId: string, costUsd: number): Promise<void> {
  await getPipelineDb().query(
    `insert into public.usage_log (brand_id, kind, run_id, cost_usd)
     select c.brand_id, 'check_cost', sr.run_id, $2
       from public.scrape_runs sr join public.competitors c on c.id = sr.competitor_id
      where sr.run_id = $1
     on conflict do nothing`,
    [runId, costUsd],
  );
}

/** What the worker's own AI calls cost a brand. */
export async function recordWorkerAiUse(
  brandId: string,
  use: ModelUse & { purpose: "alert_summary" | "briefing" },
): Promise<void> {
  await getPipelineDb().query(
    `insert into public.usage_log (brand_id, kind, purpose, model, tokens_in, tokens_out, cost_usd)
     values ($1, 'ai', $2, $3, $4, $5, $6)`,
    [brandId, use.purpose, use.model, use.tokens_in, use.tokens_out, use.cost_usd],
  );
}
