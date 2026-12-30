import { getRun, hasEnded } from "./apify";
import { log, logError } from "./log";
import { updateScrapeRunStatus } from "./db";
import { enqueueFromWorker } from "./queue-client";
import { saveRunCost } from "./spend";

export const FOLLOW_INTERVAL_MS = 3_000;
export const FOLLOW_MAX_MS = 90_000;

/**
 * Watch one run until Apify finishes it, for runs started without a completion
 * webhook (a local APP_URL Apify cannot call). This actor finishes in seconds, so
 * waiting for the stale-run sweep (3 minutes, then up to a minute more) left the
 * card on "Scraping data" long after the data existed.
 *
 * Only a hand-off: a success goes to process_apify_run, which owns writing the
 * result; a definite failure is written here. Anything unclear (Apify
 * unreachable, still running at the deadline, this process restarting) is left to
 * the sweep, which remains the backstop either way. Never throws.
 */
export async function followRun(runId: string): Promise<void> {
  const deadline = Date.now() + FOLLOW_MAX_MS;
  try {
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, FOLLOW_INTERVAL_MS));

      const run = await getRun(runId).catch(() => null);
      if (!run) continue;
      const { status } = run;

      if (status === "SUCCEEDED") {
        await enqueueFromWorker("process_apify_run", { runId });
        log("follow_run_handed_off", { runId });
        return;
      }
      if (hasEnded(status)) {
        await saveRunCost(runId, run.usageTotalUsd);
        await updateScrapeRunStatus(runId, "failed", `Apify run ${status.toLowerCase()}.`, undefined, status);
        log("follow_run_failed", { runId, status });
        return;
      }
    }
    log("follow_run_gave_up", { runId, reason: "still running; the stale-run sweep will resolve it" });
  } catch (error) {
    logError("follow_run_error", error, { runId });
  }
}
