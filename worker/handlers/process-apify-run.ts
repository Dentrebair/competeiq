import type { Job } from "pg-boss";

import type { JobData } from "@/lib/queue/jobs";
import { alertRow, baselineRows, firstRunSummary, type ApifyProduct } from "@/lib/pipeline/signal-evaluation";
import { confirmRemovals, deadAdRemoval, evaluateGrowth } from "@/lib/pipeline/growth-rules";
import type { SignalType } from "@/lib/signals";
import { baselineHistoryRows } from "@/lib/pipeline/baseline-history";
import { normalizeProducts } from "@/lib/pipeline/scraper-shapes";
import { observationRows } from "@/lib/pipeline/product-observations";
import { applyScope } from "@/lib/pipeline/run-scope";
import { summarizeRun } from "@/lib/pipeline/run-summary";
import { severityWithHistory } from "@/lib/pipeline/sale-history";
import { getItems, getRun } from "../apify";
import { addUnitsLeft, checkAds, confirmStock, stillOpen } from "../evidence";
import { log, logError } from "../log";
import { addSaleHistory, addShipping } from "../offers";
import { enqueueFromWorker } from "../queue-client";
import { saveRunCost } from "../spend";
import {
  getCompetitorForRun,
  getBaseline,
  getHeldCuts,
  getRivalPromos,
  getSaleChecks,
  getSellouts,
  getUnitsLeft,
  persistProcessedRun,
  recordRunError,
  updateScrapeRunStatus,
  recordRunCollected,
} from "../db";

/**
 * Turn one finished Collection Run into Alerts and a new Baseline.
 *
 * 1. Fetch the run and dataset from Apify API
 * 2. Find what changed and how much it matters (growth-rules.ts)
 * 3. Open the pages of what looks sold out or gone, look for ads (evidence.ts), and put
 *    sales in proportion: how usual, what shipping adds (offers.ts)
 * 4. Persist in one transaction: alerts + baseline updates
 * 5. Realtime shows them in the browser, and send_message emails or posts them
 *
 * No model is called. What a change means and what to do about it are written only when the
 * owner asks (app/api/analysis, ADR-0015).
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
  // failure that happens after Apify succeeded (empty dataset, a
  // database error), where this stays "SUCCEEDED" and the fault is ours.
  let apifyStatus: string | undefined;

  try {
    const run = await getRun(runId);
    apifyStatus = run.status;
    // Whatever became of the run, it was paid for.
    await saveRunCost(runId);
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
    const { changes: withAds, deadAds } = await checkAds(
      competitor,
      await addSaleHistory(stock.changes, (handles) => getSaleChecks(competitor.id, runId, handles), now),
      (reportsCatalog ? missing.newlyMissing : []).map((handle) => ({
        handle,
        title: known.get(handle)?.product_title || handle,
        url: known.get(handle)?.product_url ?? null,
      })),
    );
    const changes = (await addShipping(withAds, competitor.url)).map((change) => ({ ...change, severity: severityWithHistory(change) }));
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

    const alerts = changes.map((change) => alertRow(change, runId));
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
