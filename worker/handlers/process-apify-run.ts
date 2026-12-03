import type { Job } from "pg-boss";

import type { JobData } from "@/lib/queue/jobs";
import {
  evaluateSignals,
  firstRunSummary,
  interpretationRequest,
  parseInterpretation,
  alertRow,
  baselineRows,
} from "@/lib/pipeline/signal-evaluation";
import type { ApifyProduct, Interpretation, DetectedChange } from "@/lib/pipeline/signal-evaluation";
import type { SignalType } from "@/lib/signals";
import { baselineHistoryRows } from "@/lib/pipeline/baseline-history";
import { summarizeRun } from "@/lib/pipeline/run-summary";
import { requireEnv } from "@/lib/env";
import { geminiJson, isGeminiConfigured } from "@/lib/gemini";
import {
  INTERPRETATION_OUTPUT_SCHEMA,
  INTERPRETATION_OUTPUT_SCHEMA_WITH_SCORE,
} from "@/lib/pipeline/interpretation-prompt";
import { log, logError } from "../log";
import {
  getCompetitorForRun,
  getBaseline,
  persistProcessedRun,
  recordRunError,
  updateScrapeRunStatus,
  getBrandProfile,
  recordRunCollected,
} from "../db";

const APIFY_API_URL = "https://api.apify.com/v2";

/**
 * Turn one finished Collection Run into Alerts and a new Baseline.
 *
 * 1. Fetch the run and dataset from Apify API
 * 2. Evaluate signals: detect changes (price, catalog, promo)
 * 3. Have the model interpret each change (with retries)
 * 4. Persist in one transaction: alerts + baseline updates
 * 5. Deliver via Realtime to the browser
 */
export async function processApifyRun(jobs: Job<JobData["process_apify_run"]>[]): Promise<void> {
  for (const job of jobs) {
    try {
      await processRun(job);
    } catch (error) {
      logError("process_apify_run_failed", error, { runId: job.data.runId });
      throw error;
    }
  }
}

async function processRun(job: Job<JobData["process_apify_run"]>): Promise<void> {
  const { runId } = job.data;

  // The job carries only a run ID (ADR-0005: never trust the webhook body),
  // so the competitor comes from our own record, not from Apify or the webhook.
  const competitor = await getCompetitorForRun(runId);
  if (!competitor) {
    throw new Error(`No scrape_runs record for run ${runId} — cannot resolve its competitor`);
  }

  log("process_apify_run_started", { runId, competitorId: competitor.id, name: competitor.name });
  await updateScrapeRunStatus(runId, "processing");

  // Set once Apify's run is fetched, so a failure caught below can record
  // what Apify actually said (FAILED/TIMED_OUT/ABORTED) — distinct from a
  // failure that happens after Apify succeeded (empty dataset, model
  // errors), where this stays "SUCCEEDED" and the fault is ours.
  let apifyStatus: string | undefined;

  try {
    const run = await fetchApifyRun(runId);
    apifyStatus = run.status;
    if (run.status !== "SUCCEEDED") {
      throw new Error(`Apify run ${runId} is ${run.status}, not SUCCEEDED`);
    }
    if (!run.defaultDatasetId) {
      throw new Error(`Apify run ${runId} has no dataset`);
    }

    const products = await fetchApifyDataset(run.defaultDatasetId);
    // Global rule: an empty dataset from a successful run is a failure signal
    // until proven otherwise, not "nothing changed".
    if (products.length === 0) {
      throw new Error(`Apify run ${runId} returned an empty dataset`);
    }
    log("process_apify_run_dataset_fetched", { runId, productCount: products.length });

    const baseline = await getBaseline(competitor.id);
    const requestedSignals = competitor.requestedSignals as SignalType[] | null;
    const changes: DetectedChange[] = evaluateSignals(products, baseline, competitor, requestedSignals);

    // A first run correctly produces nothing from price/catalog/inventory —
    // there's no baseline yet to compare against (see evaluateSignals). But
    // the operator still wants to see something after their first Run Now,
    // not silence — added separately so the WF-02 parity-tested diff
    // branches above are never touched by this.
    const isFirstRun = baseline.filter((row) => row?.product_handle).length === 0;
    if (isFirstRun) {
      const summary = firstRunSummary(products, competitor);
      const allowed = requestedSignals ? new Set<string>(requestedSignals) : null;
      changes.push(...summary.filter((change) => !allowed || allowed.has(change.signal_type)));
    }

    log("process_apify_run_changes_evaluated", {
      runId,
      changeCount: changes.length,
      isFirstRun,
      requestedSignals: competitor.requestedSignals ?? "all",
    });

    // The brand profile only sharpens the wording. If it cannot be read (a grant not
    // yet applied, a blip), the changes are still worth recording, so carry on
    // generalised rather than failing the whole run over it.
    const brand = changes.length
      ? await getBrandProfile().catch((error: unknown) => {
          logError("brand_profile_unreadable", error, { runId });
          return null;
        })
      : null;
    const interpretations = await Promise.all(
      changes.map((change) => interpretWithRetry(change, brand)),
    );
    const alerts = changes.map((change, i) => ({
      ...alertRow(change, interpretations[i], runId),
      // The first look at a store records its catalogue; nothing has changed yet, so there is
      // no move to rate.
      impact_score: change.is_baseline ? null : (interpretations[i]?.impact_score ?? null),
    }));

    const now = new Date();
    await persistProcessedRun({
      runId,
      competitorId: competitor.id,
      alerts,
      baseline: baselineRows(products, competitor.id, now),
      baselineHistory: baselineHistoryRows(products, baseline, competitor.id, runId),
    });

    // What this run pulled, for the card. Never a reason to fail the run: the alerts and
    // baseline are already saved, and the summary is only a courtesy.
    await recordRunCollected(runId, summarizeRun(products)).catch((error: unknown) =>
      logError("run_summary_not_recorded", error, { runId }),
    );

    // run.defaultDatasetId is confirmed non-null above (line 65-67).
    await updateScrapeRunStatus(runId, "succeeded", undefined, run.defaultDatasetId, "SUCCEEDED");
    log("process_apify_run_succeeded", { runId, competitorId: competitor.id, alertCount: alerts.length });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await recordRunError(competitor.id, message);
    await updateScrapeRunStatus(runId, "failed", message, undefined, apifyStatus);
    throw error;
  }
}

/**
 * Verified against a live `GET /v2/actor-runs/{id}` response (run
 * 7K7t0Nh2X0lqm7i9D, Death Wish Coffee, 2026-08-23): the response is wrapped
 * in `data`, and `status`/`defaultDatasetId` are exactly these field names.
 */
async function fetchApifyRun(runId: string) {
  const res = await fetch(`${APIFY_API_URL}/actor-runs/${runId}`, {
    headers: { Authorization: `Bearer ${requireEnv("APIFY_API_TOKEN")}` },
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch Apify run ${runId}: ${res.status} ${res.statusText}`);
  }

  const body = (await res.json()) as {
    data: { id: string; status: string; defaultDatasetId: string | null; finishedAt: string };
  };
  return body.data;
}

async function fetchApifyDataset(datasetId: string): Promise<ApifyProduct[]> {
  const res = await fetch(`${APIFY_API_URL}/datasets/${datasetId}/items`, {
    headers: { Authorization: `Bearer ${requireEnv("APIFY_API_TOKEN")}` },
  });

  if (!res.ok) {
    throw new Error(
      `Failed to fetch Apify dataset ${datasetId}: ${res.status} ${res.statusText}`,
    );
  }

  const items = (await res.json()) as ApifyProduct[];
  return items;
}

let warnedUnconfigured = false;

/**
 * The words for one change, or null when the model could not provide them — in
 * which case the alert is still written, marked unclassified, rather than lost.
 */
async function interpretWithRetry(
  change: Parameters<typeof interpretationRequest>[0],
  brand: Awaited<ReturnType<typeof getBrandProfile>> = null,
  maxRetries: number = 3,
): Promise<Interpretation | null> {
  // No key is not a transient failure. Retrying with backoff would only delay
  // every alert by three seconds to arrive at the same answer.
  if (!isGeminiConfigured()) {
    if (!warnedUnconfigured) {
      warnedUnconfigured = true;
      logError("interpretation_not_configured", new Error("GEMINI_API_KEY is not set"), {
        effect: "alerts are saved unclassified",
      });
    }
    return null;
  }

  const { system, messages } = interpretationRequest(change, brand);

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      // Low thinking: this is a two-sentence read of a figure that is already
      // known, run on every change, and the budget includes thinking tokens.
      const reply = await geminiJson<unknown>(
        messages[0].content,
        brand ? INTERPRETATION_OUTPUT_SCHEMA_WITH_SCORE : INTERPRETATION_OUTPUT_SCHEMA,
        {
          system,
          thinking: "low",
          maxOutputTokens: 4000,
        },
      );
      const reading = parseInterpretation(JSON.stringify(reply));
      // Without a business profile there is nothing to score against.
      return brand ? reading : { ...reading, impact_score: null };
    } catch (error) {
      if (attempt === maxRetries - 1) {
        logError("interpretation_call_exhausted", error, {
          change: change.product_title,
          competitor: change.competitor_name,
        });
        return null;
      }
      const delay = Math.pow(2, attempt) * 1000;
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  return null;
}
