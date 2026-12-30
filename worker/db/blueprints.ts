import type { ObservedProduct } from "@/lib/blueprint/catalogue";
import type { BlueprintReport } from "@/lib/blueprint/report";
import type { RunSummary } from "@/lib/pipeline/run-summary";
import type { AgentRun } from "@/lib/types/database";
import { getPipelineDb, warnIfNoRowMatched } from "./pool";

/** The comparison half of a Launch Blueprint. */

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
