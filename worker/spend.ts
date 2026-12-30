import type { ModelUse } from "@/lib/model-cost";

import { recordCheckCost, recordLookupCost, recordWorkerAiUse, type WorkerAiPurpose } from "./db";
import { log, logError } from "./log";

/**
 * What a brand's checks and AI use cost (supabase/36). Neither of these ever throws: work
 * that is already done must not fail over its own receipt.
 */

/**
 * What Apify says a finished run cost (`usageTotalUsd`). Called wherever the worker learns a
 * run is over, failed ones too, because they are paid for as well.
 */
export const saveRunCost = (runId: string, usageTotalUsd: unknown): Promise<void> =>
  saveCost(runId, usageTotalUsd, (usd) => recordCheckCost(runId, usd));

/** The same for a paid lookup that is not a check of the store, so has no row in `scrape_runs`. */
export const savePaidLookup = (brandId: string, purpose: "meta_ads" | "reviews", runId: string, usageTotalUsd: unknown): Promise<void> =>
  saveCost(runId, usageTotalUsd, (usd) => recordLookupCost(brandId, purpose, runId, usd));

async function saveCost(runId: string, usd: unknown, record: (usd: number) => Promise<void>): Promise<void> {
  if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) {
    log("check_cost_unknown", { runId });
    return;
  }
  try {
    await record(usd);
  } catch (error) {
    logError("check_cost_not_recorded", error, { runId });
  }
}

/** What one job's AI calls cost together. Null when it made none. */
export async function saveAiUse(brandId: string, purpose: WorkerAiPurpose, use: ModelUse | null): Promise<void> {
  if (!use) return;
  try {
    await recordWorkerAiUse(brandId, { purpose, ...use });
  } catch (error) {
    logError("ai_use_not_recorded", error, { brandId, purpose });
  }
}
