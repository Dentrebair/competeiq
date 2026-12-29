import { randomUUID } from "node:crypto";

import type { Job, JobWithMetadata } from "pg-boss";

import type { JobData } from "@/lib/queue/jobs";
import { requireEnv } from "@/lib/env";
import { planRead, type ReadInput } from "@/lib/pipeline/run-scope";
import { log, logError } from "../log";
import { followRun } from "../follow-run";
import { describeStartFailure } from "../start-errors";
import { BLOCKED_RUN_PREFIX } from "@/lib/scrape-runs";
import { checkShopifyCompat, type CompatResult } from "@/lib/store-compat";
import {
  getScrapeTarget,
  getTrackedProducts,
  recordRunError,
  recordScrapeRun,
  updateScrapeRunStatus,
  upsertCompetitorCompat,
} from "../db";


const APIFY_API_URL = "https://api.apify.com/v2";

/**
 * trovevault/shopify-products-scraper — verified live against the actor and
 * the exact input n8n's last production run used (2026-09-14): domains, a
 * residential proxy, and maxProducts. Which addresses and how many products come
 * from what the owner chose to monitor (lib/pipeline/run-scope.ts); the number is
 * never left at the Actor's default of 0, which reads, and bills, a whole
 * catalogue. One fixed actor for every competitor, so this is a constant, not config.
 */
const ACTOR_ID = "dsYHmuqeHvtR7NYxx";

/**
 * Ceiling passed to Apify itself for how long one run is allowed to take.
 * Real observed runtimes for this actor are 10-15s (Apify console) — 5
 * minutes is generous headroom for a slower catalog while still capping a
 * genuinely hung run, which otherwise has no ceiling we control at all.
 */
const RUN_TIMEOUT_SECONDS = 300;

/**
 * Start one Apify scrape for a competitor: run the Actor directly and record
 * the run so process_apify_run can resolve its competitor later. A lost
 * completion webhook is caught by the independent stale-run sweep
 * (worker/handlers/sweep-stale-runs.ts), not by a per-run backstop chain
 * scheduled from here — see git history for the removed check_apify_run,
 * which the sweep made fully redundant while also being strictly faster
 * (minutes instead of 30) and immune to the reschedule-chain failures that
 * job could hit.
 */
export async function startScrape(jobs: Job<JobData["start_scrape"]>[]): Promise<void> {
  // JobHandlers (lib/queue/jobs.ts) types every handler's parameter as the
  // plain Job for shared simplicity; this job's work options set
  // includeMetadata: true specifically so pg-boss actually hands it
  // JobWithMetadata (retryCount and the rest) at runtime.
  const withMetadata = jobs as unknown as JobWithMetadata<JobData["start_scrape"]>[];
  for (const job of withMetadata) {
    try {
      await runStartScrape(job.data, job.retryCount);
    } catch (error) {
      logError("start_scrape_failed", error, { competitorId: job.data.competitorId });
      await showStartFailure(job.data.competitorId, error, job.data.signalTypes, job.retryCount);
      throw error;
    }
  }
}

/**
 * A failed start must be visible on the card, not only in the worker's log: with
 * no row at all the operator clicks Run Now and sees "Never run" forever. Recorded
 * the same way as a refused run (and with the same prefix, so it does not start
 * the Run Now cooldown). The job still throws afterwards so pg-boss retries it.
 */
async function showStartFailure(
  competitorId: string,
  error: unknown,
  signalTypes?: string[],
  retryCount?: number,
): Promise<void> {
  try {
    const message = describeStartFailure(error);
    const runId = `${BLOCKED_RUN_PREFIX}${randomUUID()}`;
    await recordScrapeRun(runId, competitorId, signalTypes, retryCount);
    await updateScrapeRunStatus(runId, "failed", message);
    await recordRunError(competitorId, message);
  } catch (surfacing) {
    // Never let reporting the failure replace the failure itself.
    logError("start_scrape_failure_not_recorded", surfacing, { competitorId });
  }
}

async function runStartScrape(
  { competitorId, signalTypes, trigger }: JobData["start_scrape"],
  retryCount?: number,
): Promise<void> {
  const competitor = await getScrapeTarget(competitorId);
  if (!competitor) {
    throw new Error(`No active competitor ${competitorId} to scrape`);
  }

  // The app clears the schedule when automatic checks are off. This covers the ones it
  // did not: saved before the switch existed, or left behind by a failed clear.
  if (trigger !== "manual" && !competitor.autoCheck) {
    log("start_scrape_skipped", { competitorId, reason: "automatic checks are off" });
    return;
  }

  log("start_scrape_started", {
    competitorId,
    name: competitor.name,
    url: competitor.url,
    signalTypes: signalTypes ?? "all",
    retryCount: retryCount ?? 0,
  });

  // Apify cannot say in advance whether a store is readable — only a run can,
  // and a run costs credits. Check what is deterministic first, every time:
  // a store that was fine when added can later put up a password page.
  const compat = await preflight(competitor.url);
  try {
    await upsertCompetitorCompat(competitor.id, compat);
  } catch (error) {
    // Recording the verdict must never be the reason a scrape does not happen.
    logError("start_scrape_compat_record_failed", error, { competitorId });
  }

  if (compat.status === "blocked") {
    const reason = compat.reasons[0] ?? "This store cannot be scraped.";
    // A row in scrape_runs, not just a log line: without one the operator
    // clicks Run Now and nothing at all appears on the card. The id is ours
    // (there is no Apify run) and the prefix keeps it out of the cooldown.
    const runId = `${BLOCKED_RUN_PREFIX}${randomUUID()}`;
    await recordScrapeRun(runId, competitor.id, signalTypes, retryCount);
    await updateScrapeRunStatus(runId, "failed", reason);
    await recordRunError(competitor.id, reason);
    log("start_scrape_blocked", { competitorId, reason });
    return;
  }

  if (compat.status === "warning") {
    log("start_scrape_compat_warning", { competitorId, reasons: compat.reasons });
  }

  const { input, scope } = planRead(competitor, await getTrackedProducts(competitor.id, competitor.scopeVersion));
  const run = await startApifyRun(competitor.url, input);
  await recordScrapeRun(run.id, competitor.id, signalTypes, retryCount, scope);

  // No webhook will announce this run's end, so watch it ourselves rather than
  // leave the card waiting for the sweep. Not awaited: the job is done once the run
  // is started, and the sweep covers a restart mid-watch.
  if (!run.webhook) void followRun(run.id);

  log("start_scrape_run_created", {
    competitorId,
    runId: run.id,
    scope: scope.mode,
    readBy: scope.read_by,
    readLimit: scope.read_limit,
  });
}

/**
 * `/v2/actors/{actorId}/runs` (plural) — the documented current endpoint
 * (docs.apify.com/api/v2/actors-runs-post). The old `/v2/acts/` form worked
 * (a legacy alias from before Apify renamed "acts" to "actors") but wasn't
 * the documented path; switched to match every other Apify call in this
 * codebase, all of which use the current, confirmed endpoints.
 *
 * Webhook mechanism verified separately (Apify docs: `webhooks` query
 * param, base64-encoded JSON array of {eventTypes, requestUrl,
 * payloadTemplate, headersTemplate}).
 */
/** Never throws: our own network failing is a warning about the check, not a verdict on the store. */
async function preflight(url: string): Promise<CompatResult> {
  try {
    return await checkShopifyCompat(new URL(url).origin);
  } catch {
    return {
      status: "warning",
      reasons: ["The pre-check could not run from the worker."],
      evidence: null,
      checkedAt: new Date().toISOString(),
    };
  }
}

/**
 * Apify rejects a webhook whose address is not publicly reachable ("requestUrl
 * must be a valid URL", a 400 for the whole run), which is what a local
 * `http://localhost:3000` APP_URL is. Leaving the webhook off is safe: the
 * once-a-minute stale-run sweep re-polls Apify and hands the finished run to
 * process_apify_run, a few minutes later than the webhook would have.
 */
export function isPublicWebhookUrl(appUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(appUrl);
  } catch {
    return false;
  }
  const host = parsed.hostname;
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return false;
  return !(
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host)
  );
}

async function startApifyRun(
  url: string,
  input: ReadInput,
): Promise<{ id: string; webhook: boolean }> {
  // Trailing slash on APP_URL (easy to paste in as-is from a browser address
  // bar) would otherwise double up before /api/webhooks/apify.
  const appUrl = requireEnv("APP_URL").replace(/\/+$/, "");
  const secret = requireEnv("APIFY_WEBHOOK_SECRET");

  let webhookQuery = "";
  if (isPublicWebhookUrl(appUrl)) {
    const webhooks = [
      {
        eventTypes: ["ACTOR.RUN.SUCCEEDED"],
        requestUrl: `${appUrl}/api/webhooks/apify`,
        payloadTemplate: "{\"resource\":{{resource}}}",
        // Never in the URL (ADR-0005) — the route reads this header in constant time.
        headersTemplate: JSON.stringify({ "x-webhook-secret": secret }),
      },
    ];
    webhookQuery = `webhooks=${encodeURIComponent(Buffer.from(JSON.stringify(webhooks)).toString("base64"))}&`;
  } else {
    log("start_scrape_webhook_skipped", {
      reason: "APP_URL is not publicly reachable, so Apify cannot call it; the stale-run sweep will pick up the result",
    });
  }

  const res = await fetch(
    `${APIFY_API_URL}/actors/${ACTOR_ID}/runs?${webhookQuery}timeout=${RUN_TIMEOUT_SECONDS}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${requireEnv("APIFY_API_TOKEN")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...input,
        proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ["RESIDENTIAL"] },
      }),
    },
  );

  if (!res.ok) {
    // Apify says exactly what it objected to; "400 Bad Request" alone hides it.
    const detail = await res
      .json()
      .then((body: { error?: { message?: string } }) => body.error?.message)
      .catch(() => undefined);
    throw new Error(`Failed to start Apify run for ${url}: ${res.status} ${res.statusText}${detail ? ` — ${detail}` : ""}`);
  }

  const body = (await res.json()) as { data: { id: string } };
  return { id: body.data.id, webhook: webhookQuery !== "" };
}
