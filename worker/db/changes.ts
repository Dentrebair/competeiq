import type { BaselineHistoryRow } from "@/lib/pipeline/baseline-history";
import type { HeldCut, RivalPromo } from "@/lib/pipeline/growth-rules";
import type { ObservationRow } from "@/lib/pipeline/product-observations";
import { HISTORY_DAYS, SALE_PCT, type Watched } from "@/lib/pipeline/sale-history";
import type { AlertRow, BaselineEntry, BaselineRow } from "@/lib/pipeline/signal-evaluation";
import { getPipelineDb } from "./pool";

/** What a run is compared with, and the one write that saves everything it found. */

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

/** What earlier checks found of these products' prices, this run left out. One row for each check. */
export async function getSaleChecks(competitorId: string, runId: string, handles: string[]): Promise<Watched> {
  const db = getPipelineDb();
  const [checks, first] = await Promise.all([
    db.query<{ at: Date; discounted: number; pct: number | null }>(
      `select min(observed_at) as at,
              count(*) filter (where discount_pct >= $4)::int as discounted,
              (percentile_cont(0.5) within group (order by discount_pct) filter (where discount_pct >= $4))::float as pct
         from public.product_observations
        where competitor_id = $1 and run_id <> $2 and product_handle = any($3)
          and observed_at > now() - make_interval(days => $5)
        group by run_id
        order by 1`,
      [competitorId, runId, handles, SALE_PCT, HISTORY_DAYS],
    ),
    db.query<{ since: Date | null }>(
      `select min(observed_at) as since from public.product_observations
        where competitor_id = $1 and run_id <> $2 and product_handle = any($3)`,
      [competitorId, runId, handles],
    ),
  ]);
  return {
    checks: checks.rows.map(({ at, discounted, pct }) => ({ at: new Date(at).toISOString(), discounted, pct })),
    since: first.rows[0]?.since ? new Date(first.rows[0].since).toISOString() : null,
  };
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

/** How many each product's store last showed, for those that show it, in the last 30 days. */
export async function getUnitsLeft(competitorId: string, runId: string): Promise<Map<string, { units: number; on: string }>> {
  const { rows } = await getPipelineDb().query<{ product_handle: string; units_left: number; observed_at: Date }>(
    `select distinct on (product_handle) product_handle, units_left, observed_at
       from public.product_observations
      where competitor_id = $1 and run_id <> $2 and units_left is not null and observed_at > now() - interval '30 days'
      order by product_handle, observed_at desc`,
    [competitorId, runId],
  );
  return new Map(rows.map((row) => [row.product_handle, { units: row.units_left, on: new Date(row.observed_at).toISOString() }]));
}

export interface PersistRunParams {
  runId: string;
  competitorId: string;
  /** The alert rows Signal Evaluation decides. */
  alerts: AlertRow[];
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
}: PersistRunParams): Promise<string[]> {
  const db = getPipelineDb();
  const client = await db.connect();
  const added: string[] = [];

  try {
    await client.query("begin");

    for (const alert of alerts) {
      const { rows } = await client.query<{ id: string }>(
        `insert into public.alerts (
           workflow, competitor_id, competitor_name, signal_type, severity,
           summary, impact, recommended_action, product_title, product_handle,
           product_url, currency, previous_price, current_price, delta_pct,
           ai_available, dedupe_key, event, facts, matched_product, move_channel, brand_id
         ) values (
           'worker', $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17,
           $18::jsonb, $19, $20, (select c.brand_id from public.competitors c where c.id = $1)
         )
         on conflict (dedupe_key) do nothing
         returning id`,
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
          alert.event,
          JSON.stringify(alert.facts),
          alert.matched_product,
          alert.move_channel,
        ],
      );
      if (rows[0]) added.push(rows[0].id);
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
           compare_at_price, discount_pct, in_stock, units_left, variants, published_at, product_type, brand_id
         )
         select r.competitor_id, r.run_id, r.product_handle, r.product_title, r.currency, r.price_min, r.price_max,
                r.compare_at_price, r.discount_pct, r.in_stock, r.units_left, r.variants, r.published_at, r.product_type, c.brand_id
           from jsonb_to_recordset($1::jsonb) as r(
             competitor_id uuid, run_id text, product_handle text, product_title text, currency text,
             price_min numeric, price_max numeric, compare_at_price numeric, discount_pct numeric,
             in_stock boolean, units_left integer, variants jsonb, published_at timestamptz, product_type text)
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
    return added;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
