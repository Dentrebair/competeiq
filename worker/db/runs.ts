import { type MonitoringScope, type ScopeColumns, scopeFromColumns } from "@/lib/monitoring-scope";
import type { RunScope, TrackedProduct } from "@/lib/pipeline/run-scope";
import { logError } from "../log";
import { getPipelineDb } from "./pool";

/** Checks of a competitor's store: what to read, where each run has got to, and what the pre-check found. */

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
  /** Read how many units are left, with the scraper that can (supabase/37). Off by default. */
  stockCounts: boolean;
}

/** What start_scrape needs to build the Actor input: the store, and which of its products to read. */
export async function getScrapeTarget(competitorId: string): Promise<ScrapeTargetRow | null> {
  const db = getPipelineDb();
  const { rows } = await db.query<
    { id: string; name: string; url: string; scope_version: number; auto_check: boolean; show_stock_counts: boolean } & ScopeColumns
  >(
    // Not for a brand whose pilot has ended (supabase/36).
    `select c.id, c.name, c.url, c.scope_mode, c.scope_limit, c.scope_handles, c.scope_version, c.auto_check, b.show_stock_counts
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
    stockCounts: row.show_stock_counts,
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
  domain: string;
  url: string;
  /** Where their ads are looked up. Null until the owner adds it. */
  facebookPage: string | null;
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
    CompetitorRow & {
      brand_id: string; domain: string; url: string; facebook_page_url: string | null;
      requested_signals: string[] | null; enabled_signals: string[]; scope: RunScope | null;
    }
  >(
    `select c.id, c.name, c.brand_id, c.domain, c.url, c.facebook_page_url, sr.requested_signals, sr.scope,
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
    domain: row.domain,
    url: row.url,
    facebookPage: row.facebook_page_url,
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
