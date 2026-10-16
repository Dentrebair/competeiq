/**
 * scrape_runs ids that were never an Apify run: the worker's pre-check refused
 * to start one (see worker/handlers/start-scrape.ts), and recorded the refusal
 * as a failed row so the operator sees it. Shared because the app has to tell
 * them apart too — a refused run costs nothing and must not start the Run Now
 * cooldown.
 */
export const BLOCKED_RUN_PREFIX = "blocked:";

export function isBlockedRun(runId: string | null | undefined): boolean {
  return Boolean(runId && runId.startsWith(BLOCKED_RUN_PREFIX));
}
