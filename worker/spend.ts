import type { ModelUse } from "@/lib/model-cost";

import { recordCheckCost, recordWorkerAiUse } from "./db";
import { log, logError } from "./log";

/**
 * What a brand's checks and AI use cost (supabase/36). Neither of these ever throws: work
 * that is already done must not fail over its own receipt.
 */

/**
 * What Apify says a finished run cost (`usageTotalUsd`). Called wherever the worker learns a
 * run is over, failed ones too, because they are paid for as well.
 */
export async function saveRunCost(runId: string, usageTotalUsd: unknown): Promise<void> {
  if (typeof usageTotalUsd !== "number" || !Number.isFinite(usageTotalUsd) || usageTotalUsd < 0) {
    log("check_cost_unknown", { runId });
    return;
  }
  try {
    await recordCheckCost(runId, usageTotalUsd);
  } catch (error) {
    logError("check_cost_not_recorded", error, { runId });
  }
}

/** What one job's AI calls cost together. Null when it made none. */
export async function saveAiUse(brandId: string, purpose: "alert_summary" | "briefing", use: ModelUse | null): Promise<void> {
  if (!use) return;
  try {
    await recordWorkerAiUse(brandId, { purpose, ...use });
  } catch (error) {
    logError("ai_use_not_recorded", error, { brandId, purpose });
  }
}
