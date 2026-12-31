import type { ModelUse } from "@/lib/model-cost";
import type { JobData, PaidLookup } from "@/lib/queue/jobs";
import { SOCIAL } from "@/lib/quotas";

import { recordLookupCost, recordWorkerAiUse, type WorkerAiPurpose } from "./db";
import { logError } from "./log";
import { enqueueFromWorker } from "./queue-client";

/**
 * What a brand's checks and AI use cost (supabase/36). Neither of these ever throws: work
 * that is already done must not fail over its own receipt.
 */

/**
 * Apify adds a run's cost up after the run is over: read at the moment it ends, a check that
 * cost 17 cents says 0 (seen 2026-12-30). So it is read again once it has settled.
 */
const COST_SETTLES_AFTER_SECONDS = 300;

/** Called wherever the worker learns a run is over, failed ones too, because they are paid for as well. */
export const saveRunCost = (runId: string): Promise<void> => readCostLater({ runId });

/** The same for a paid lookup that is not a check of the store, so has no row in `scrape_runs`. */
export const savePaidLookup = (brandId: string, purpose: PaidLookup, runId: string): Promise<void> =>
  readCostLater({ runId, lookup: { brandId, purpose } });

async function readCostLater(data: JobData["record_run_cost"]): Promise<void> {
  try {
    await enqueueFromWorker("record_run_cost", data, { startAfter: COST_SETTLES_AFTER_SECONDS, singletonKey: data.runId });
  } catch (error) {
    logError("check_cost_not_recorded", error, { runId: data.runId });
  }
}

/** What reading Reddit and video ads cost for one brief. Known at once, because it is counted in credits. */
export async function saveSocialReads(brandId: string, briefId: string, credits: number): Promise<void> {
  if (credits <= 0) return;
  try {
    await recordLookupCost(brandId, "social", `social:${briefId}`, credits * SOCIAL.usdPerCredit);
  } catch (error) {
    logError("social_cost_not_recorded", error, { brandId, briefId });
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
