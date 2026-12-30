import type { Job } from "pg-boss";

import type { JobData } from "@/lib/queue/jobs";
import {
  firstRunSummary,
  interpretationRequest,
  interpretationSchema,
  parseInterpretation,
  alertRow,
  baselineRows,
} from "@/lib/pipeline/signal-evaluation";
import { confirmRemovals, deadAdRemoval, evaluateGrowth } from "@/lib/pipeline/growth-rules";
import type { ApifyProduct, Interpretation, DetectedChange } from "@/lib/pipeline/signal-evaluation";
import type { SignalType } from "@/lib/signals";
import { baselineHistoryRows } from "@/lib/pipeline/baseline-history";
import { normalizeProducts } from "@/lib/pipeline/scraper-shapes";
import { observationRows } from "@/lib/pipeline/product-observations";
import { applyScope } from "@/lib/pipeline/run-scope";
import { summarizeRun } from "@/lib/pipeline/run-summary";
import { adClaimIn, priceCutIn, withoutAdClaims } from "@/lib/agent/guardrails";
import { GeminiError, geminiJsonWithUsage, isGeminiConfigured, modelFor } from "@/lib/gemini";
import { addUse, modelUse, type ModelUse } from "@/lib/model-cost";
import { getItems, getRun } from "../apify";
import { addUnitsLeft, checkAds, confirmStock, stillOpen } from "../evidence";
import { log, logError } from "../log";
import { enqueueFromWorker } from "../queue-client";
import { saveAiUse, saveRunCost } from "../spend";
import {
  getCompetitorForRun,
  getBaseline,
  getHeldCuts,
  getRivalPromos,
  getSellouts,
  getUnitsLeft,
  persistProcessedRun,
  recordRunError,
  updateScrapeRunStatus,
  getBrandProfile,
  recordRunCollected,
} from "../db";

/**
 * Turn one finished Collection Run into Alerts and a new Baseline.
 *
 * 1. Fetch the run and dataset from Apify API
 * 2. Find what changed and how much it matters (growth-rules.ts)
 * 3. Open the pages of what looks sold out or gone, and look for ads (evidence.ts)
 * 4. Have the model interpret each change (with retries)
 * 5. Persist in one transaction: alerts + baseline updates
 * 6. Realtime shows them in the browser, and send_message emails or posts them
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
    const run = await getRun(runId);
    apifyStatus = run.status;
    // Whatever became of the run, it was paid for.
    await saveRunCost(runId, run.usageTotalUsd);
    if (run.status !== "SUCCEEDED") {
      throw new Error(`Apify run ${runId} is ${run.status}, not SUCCEEDED`);
    }
    if (!run.defaultDatasetId) {
      throw new Error(`Apify run ${runId} has no dataset`);
    }

    const read = normalizeProducts(await getItems<ApifyProduct>(run.defaultDatasetId));
    // Global rule: an empty dataset from a successful run is a failure signal
    // until proven otherwise, not "nothing changed". The Actor skips a
    // store that refuses it and still reports success, so this is what a refusal looks like.
    if (read.length === 0) {
      throw new Error(
        competitor.scope?.read_by === "names"
          ? "The store did not return any of the products you are monitoring. It may be limiting requests, or they may have been renamed or taken down."
          : `Apify run ${runId} returned an empty dataset`,
      );
    }

    const baseline = await getBaseline(competitor.id);
    const scoped = applyScope(competitor.scope ?? null, read, baseline);
    const { products } = scoped;
    log("process_apify_run_dataset_fetched", {
      runId,
      productCount: read.length,
      monitoredCount: products.length,
      isPick: scoped.isPick,
      missing: scoped.result?.missing ?? 0,
    });
    if (products.length === 0) {
      throw new Error("None of the products you are monitoring were found in this store. Choose what to monitor again.");
    }

    const requestedSignals = competitor.requestedSignals as SignalType[] | null;
    // A signal the operator switched off is still read, so its Baseline stays current and
    // switching it back on does not report months of old changes. It just raises no alert.
    // One left out of a Run Now is different: its Baseline waits for the next full check.
    const reported = requestedSignals ?? (competitor.enabledSignals as SignalType[] | undefined) ?? null;
    const checksCatalog = !requestedSignals || requestedSignals.includes("catalog_change");
    const now = new Date();
    // With catalog changes left out of this run, a missing product waits for the next one.
    const missing = confirmRemovals(checksCatalog ? scoped.removed : [], baseline, now);
    const returned = await stillOpen(missing.confirmed, baseline);
    const confirmed = missing.confirmed.filter((handle) => !returned.has(handle));
    const [sellouts, rivalPromos, heldCuts] = await Promise.all([
      getSellouts(competitor.id, runId),
      getRivalPromos(competitor.id),
      getHeldCuts(competitor.id),
    ]);
    const found = evaluateGrowth({
      products,
      baseline,
      competitor,
      scope: competitor.scope ?? null,
      catalog: scoped.catalog,
      removed: confirmed,
      sellouts,
      rivalPromos,
      heldCuts,
      allowedSignals: reported,
    });

    const stock = await confirmStock(await addUnitsLeft(found, products, () => getUnitsLeft(competitor.id, runId)));
    const reportsCatalog = !reported || reported.includes("catalog_change");
    const known = new Map(baseline.map((row) => [row.product_handle, row]));
    const { changes, deadAds } = await checkAds(
      competitor,
      stock.changes,
      (reportsCatalog ? missing.newlyMissing : []).map((handle) => ({
        handle,
        title: known.get(handle)?.product_title || handle,
        url: known.get(handle)?.product_url ?? null,
      })),
    );
    changes.push(...deadAds.map(({ ads, ...product }) => deadAdRemoval(competitor, product, { ads }, now)));
    const removed = [...confirmed, ...deadAds.map(({ handle }) => handle)];

    // Nothing to compare with on a first check, so say what was found instead of nothing.
    const isFirstRun = baseline.filter((row) => row?.product_handle).length === 0;
    if (isFirstRun) {
      const summary = firstRunSummary(products, competitor, scoped.storeReadInFull);
      const allowed = reported ? new Set<string>(reported) : null;
      changes.push(...summary.filter((change) => !allowed || allowed.has(change.signal_type)));
    }

    log("process_apify_run_changes_evaluated", {
      runId,
      changeCount: changes.length,
      isFirstRun,
      requestedSignals: competitor.requestedSignals ?? "all enabled",
    });

    // The brand profile only sharpens the wording. If it cannot be read (a grant not
    // yet applied, a blip), the changes are still worth recording, so carry on
    // generalised rather than failing the whole run over it.
    const brand = changes.length
      ? await getBrandProfile(competitor.brandId).catch((error: unknown) => {
          logError("brand_profile_unreadable", error, { runId });
          return null;
        })
      : null;
    let spent: ModelUse | null = null;
    const interpretations = await Promise.all(
      changes.map((change) => interpretWithRetry(change, brand, (use) => { spent = addUse(spent, use); })),
    );
    await saveAiUse(competitor.brandId, "alert_summary", spent);
    const alerts = changes.map((change, i) => ({
      ...alertRow(change, interpretations[i], runId),
      // The first look at a store records its catalogue; nothing has changed yet, so there is
      // no move to rate.
      impact_score: change.event === "first_check" ? null : (interpretations[i]?.impact_score ?? null),
    }));

    const added = await persistProcessedRun({
      runId,
      competitorId: competitor.id,
      alerts,
      baseline: baselineRows(products, competitor.id, now, {
        previous: baseline,
        allowedSignals: requestedSignals,
        // With catalog changes left out of this run, a product new to the store stays
        // unstamped, so the next full run still reports it.
        scopeVersion: (handle) =>
          !scoped.catalog || checksCatalog || scoped.catalog.tracked.has(handle) ? scoped.version : null,
        holdStock: stock.held,
      }),
      baselineHistory: baselineHistoryRows(products, baseline, competitor.id, runId),
      observations: observationRows(products, competitor.id, runId),
      removed:
        scoped.version !== null && removed.length > 0 ? { scopeVersion: scoped.version, handles: removed } : undefined,
      newlyMissing: missing.newlyMissing.filter((handle) => !removed.includes(handle)),
    });
    await tellOwner(competitor.brandId, runId, added);

    // What this run pulled, for the card. Never a reason to fail the run: the alerts and
    // baseline are already saved, and the summary is only a courtesy.
    const collected = { ...summarizeRun(products), ...(scoped.result ? { scope: scoped.result } : {}) };
    await recordRunCollected(runId, collected).catch((error: unknown) =>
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
 * Hand new alerts over to be emailed or posted. A separate job, so a mail service that is
 * down is tried again without redoing the check, and never fails one that is already saved.
 */
async function tellOwner(brandId: string, runId: string, alertIds: string[]): Promise<void> {
  if (alertIds.length === 0) return;
  try {
    await enqueueFromWorker("send_message", { kind: "alerts", brandId, alertIds }, { singletonKey: runId });
  } catch (error) {
    logError("alerts_not_queued_to_send", error, { runId });
  }
}

let warnedUnconfigured = false;

const plainSummary = (change: DetectedChange) => `${change.competitor_name}: ${change.product_title ?? "something in their store"} changed.`;

/**
 * The words for one change, or null when the model could not provide them — in
 * which case the alert is still written, marked unclassified, rather than lost.
 */
async function interpretWithRetry(
  change: Parameters<typeof interpretationRequest>[0],
  brand: Awaited<ReturnType<typeof getBrandProfile>>,
  onSpend: (use: ModelUse) => void,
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
  let correction = "";

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      // Low thinking: this is a two-sentence read of a figure that is already
      // known, run on every change, and the budget includes thinking tokens.
      const { data: reply, usage, model } = await geminiJsonWithUsage<unknown>(
        messages[0].content + correction,
        interpretationSchema(brand),
        {
          system,
          thinking: "low",
          maxOutputTokens: 4000,
        },
      );
      onSpend(modelUse(model, usage));
      const parsed = parseInterpretation(JSON.stringify(reply), brand);
      // Without a business profile there is nothing to score against.
      const reading = brand ? parsed : { ...parsed, impact_score: null };

      const last = correction !== "" || attempt === maxRetries - 1;
      const { ads } = change.facts;
      const rival = change.competitor_name;
      const cut = priceCutIn(reading.recommended_action, brand?.pricing_posture, rival);
      const claim = adClaimIn([reading.summary, reading.impact, reading.recommended_action].join("\n"), ads, rival);
      if (!cut && !claim) return reading;
      if (last) {
        // Asked for once more, then shown without the part that is wrong: no advice beats advice
        // they have ruled out, and no claim beats one nobody can back up.
        log("recommendation_withheld", { change: change.product_title, competitor: rival, reason: cut ?? claim });
        const action = cut ? "" : withoutAdClaims(reading.recommended_action, ads, rival);
        return {
          ...reading,
          summary: withoutAdClaims(reading.summary, ads, rival) || plainSummary(change),
          impact: reading.impact && (withoutAdClaims(reading.impact, ads, rival) || null),
          recommended_action: action,
          move_channel: action ? reading.move_channel : null,
        };
      }
      correction = [
        "\n",
        cut ? `Your last answer recommended "${cut}". The owner has ruled out price cuts. Recommend something else.` : "",
        claim ? `Your last answer said "${claim}". Nobody has seen an ad of theirs for this. Do not say they are advertising.` : "",
      ].filter(Boolean).join("\n");
    } catch (error) {
      if (error instanceof GeminiError && error.usage) onSpend(modelUse(modelFor("standard"), error.usage));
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
