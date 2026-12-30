import type { ModelUse } from "@/lib/model-cost";
import { getPipelineDb } from "./pool";

/** What checks and AI cost each brand. */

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

/** What a paid lookup cost: a competitor's ads or reviews. */
export async function recordLookupCost(brandId: string, purpose: string, runId: string, costUsd: number): Promise<void> {
  await getPipelineDb().query(
    `insert into public.usage_log (brand_id, kind, purpose, run_id, cost_usd) values ($1, 'check_cost', $2, $3, $4)
     on conflict do nothing`,
    [brandId, purpose, runId, costUsd],
  );
}

export type WorkerAiPurpose = "alert_summary" | "briefing" | "review_brief";

/** What the worker's own AI calls cost a brand. */
export async function recordWorkerAiUse(
  brandId: string,
  use: ModelUse & { purpose: WorkerAiPurpose },
): Promise<void> {
  await getPipelineDb().query(
    `insert into public.usage_log (brand_id, kind, purpose, model, tokens_in, tokens_out, cost_usd)
     values ($1, 'ai', $2, $3, $4, $5, $6)`,
    [brandId, use.purpose, use.model, use.tokens_in, use.tokens_out, use.cost_usd],
  );
}
