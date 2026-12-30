import type { Job } from "pg-boss";

import type { JobData } from "@/lib/queue/jobs";

import { getRun } from "../apify";
import { recordCheckCost, recordLookupCost } from "../db";
import { log } from "../log";

/**
 * What one finished Apify run cost, read a few minutes after it ended (worker/spend.ts).
 * Reading it is free, and both writes happen once per run however often this is tried.
 */
export async function recordRunCost(jobs: Job<JobData["record_run_cost"]>[]): Promise<void> {
  for (const { data } of jobs) {
    const { runId, lookup } = data;
    const usd = (await getRun(runId)).usageTotalUsd;
    if (typeof usd !== "number" || !Number.isFinite(usd) || usd < 0) {
      log("check_cost_unknown", { runId });
      continue;
    }
    if (lookup) await recordLookupCost(lookup.brandId, lookup.purpose, runId, usd);
    else await recordCheckCost(runId, usd);
  }
}
