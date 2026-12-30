import { facebookPageIn, librarySearch, readAds } from "@/lib/ads/library";
import type { AdLook } from "@/lib/ads/match";
import { politeGet } from "@/lib/polite-get";
import { AD_CHECK } from "@/lib/quotas";

import { claimAdCheck, saveAdCheck, type SavedAdCheck } from "./db/ads";
import { runToEnd } from "./apify";
import { log, logError } from "./log";
import { savePaidLookup } from "./spend";

/**
 * Looking a competitor up in Meta's Ad Library.
 *
 * Costs money, so: at most once a day for each competitor, within the brand's month, and
 * stopped by Apify at a fixed amount. Never throws. An alert is worth sending without this,
 * and says so when it is.
 */

const DEFAULT_SCRAPER = "apify~facebook-ads-scraper";
/**
 * The PRD's first choice gives ten ads a run on Apify's free plan and does not say it stopped.
 * On a paid plan, set META_ADS_ACTOR to it. Both take the same input.
 */
const STOPS_QUIETLY_AT: Record<string, number> = { "apidojo~facebook-ads-scraper": 10 };

const scraper = () => {
  const chosen = process.env.META_ADS_ACTOR?.trim().replace("/", "~");
  return chosen && /^[\w-]+~[\w.-]+$/.test(chosen) ? chosen : DEFAULT_SCRAPER;
};

export interface AdTarget {
  id: string;
  brandId: string;
  domain: string;
  url: string;
  facebookPage: string | null;
}

const toLook = ({ status, reason, page_url, ads, complete }: SavedAdCheck): AdLook =>
  status === "done" ? { ok: true, ads, complete, searched: page_url === null } : { ok: false, reason: reason ?? "failed" };

export async function lookAtAds(competitor: AdTarget): Promise<AdLook> {
  try {
    const claim = await claimAdCheck(competitor.id);
    if (claim.outcome === "saved") return toLook(claim.saved);
    if (claim.outcome !== "claimed") {
      log("ad_check_skipped", { competitorId: competitor.id, reason: claim.outcome });
      return { ok: false, reason: claim.outcome };
    }
    const result = await check(competitor);
    await saveAdCheck(claim.id, result);
    return toLook(result);
  } catch (error) {
    logError("ad_check_failed", error, { competitorId: competitor.id });
    return { ok: false, reason: "failed" };
  }
}

async function check(competitor: AdTarget): Promise<SavedAdCheck & { run_id: string | null }> {
  const none = { page_url: null, ads: [], complete: false, run_id: null };
  let page = competitor.facebookPage;
  let runId: string | null = null;
  try {
    // Most stores link to their page at the bottom of their own site, which is free to read.
    page ??= facebookPageIn((await politeGet(competitor.url)).body);
    const actor = scraper();
    const { run, items } = await runToEnd<unknown>(
      actor,
      { startUrls: [{ url: page ?? librarySearch(competitor.domain) }], resultsLimit: AD_CHECK.maxAds, activeStatus: "active" },
      { label: "a Meta ads check", timeoutSeconds: AD_CHECK.timeoutSeconds, maxUsd: AD_CHECK.maxUsd, onStart: async (id) => { runId = id; } },
    );
    await savePaidLookup(competitor.brandId, "meta_ads", run.id, run.usageTotalUsd);

    const ads = readAds(items);
    const unreadable = items.length > 0 && ads.length === 0;
    log("ad_check_finished", {
      competitorId: competitor.id, runId, status: run.status, rows: items.length, ads: ads.length, page,
      // The names of what came back, never its contents, to see why nothing could be read.
      ...(unreadable ? { fields: Object.keys((items[0] as object | null) ?? {}).slice(0, 20) } : {}),
    });
    if (run.status !== "SUCCEEDED" || unreadable) return { ...none, status: "failed", reason: "failed", page_url: page, run_id: runId };
    return {
      status: "done",
      reason: null,
      page_url: page,
      ads,
      complete: items.length < AD_CHECK.maxAds && items.length !== STOPS_QUIETLY_AT[actor],
      run_id: runId,
    };
  } catch (error) {
    // Written down as today's answer, so a job that runs again does not pay a second time.
    logError("ad_check_failed", error, { competitorId: competitor.id, runId });
    return { ...none, status: "failed", reason: "failed", page_url: page, run_id: runId };
  }
}
