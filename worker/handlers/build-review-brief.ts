import type { Job } from "pg-boss";

import { GeminiError, geminiJsonWithUsage, isGeminiConfigured, modelFor } from "@/lib/gemini";
import { modelUse } from "@/lib/model-cost";
import { brandBlock } from "@/lib/pipeline/digest-request";
import type { JobData } from "@/lib/queue/jobs";
import { REVIEW_BRIEF } from "@/lib/quotas";
import { REVIEW_SCHEMA, REVIEW_SYSTEM, buildBrief, readReviews, readThemes, reviewPrompt, type Review } from "@/lib/reviews/brief";

import { getLatestAds } from "../db/ads";
import { runToEnd } from "../apify";
import { getBrandProfile } from "../db";
import { log, logError } from "../log";
import { finishBrief, getBriefJob, saveBriefRun, type BriefJob } from "../db/reviews";
import { saveAiUse, savePaidLookup } from "../spend";

const SCRAPER = "jvon~shopify-reviews-scraper";
const ADS_DAYS = 30;

/** Said to the owner as it is. Anything else that goes wrong is only logged. */
class Explained extends Error {}

/**
 * One competitor's recent 1 to 3 star reviews, sorted into what comes up most.
 *
 * Paid for once: a job that runs again finds the run already recorded and stops there.
 */
export async function buildReviewBrief(jobs: Job<JobData["build_review_brief"]>[]): Promise<void> {
  for (const { data } of jobs) {
    const job = await getBriefJob(data.briefId);
    if (!job) {
      log("review_brief_skipped", { briefId: data.briefId });
      continue;
    }
    try {
      await finishBrief(job.id, { brief: await write(job) });
      log("review_brief_ready", { briefId: job.id, competitorId: job.competitor_id });
    } catch (error) {
      logError("review_brief_failed", error, { briefId: job.id, competitorId: job.competitor_id });
      await finishBrief(job.id, { error: error instanceof Explained ? error.message : "The brief couldn't be written. Try again later." });
    }
  }
}

async function write(job: BriefJob) {
  if (!isGeminiConfigured()) throw new Explained("AI isn't set up on the server yet, so the reviews can't be sorted.");

  const { run, items } = await runToEnd<unknown>(
    SCRAPER,
    { storeUrl: job.url, providerMode: "auto_best", maxReviews: REVIEW_BRIEF.maxReviews, sortBy: "newest", minRating: 1, maxRating: 3, includeProductContext: true },
    { label: "a reviews check", timeoutSeconds: REVIEW_BRIEF.timeoutSeconds, maxUsd: REVIEW_BRIEF.maxUsd, onStart: (id) => saveBriefRun(job.id, id) },
  );
  await savePaidLookup(job.brand_id, "reviews", run.id, run.usageTotalUsd);
  if (run.status !== "SUCCEEDED") throw new Explained("Their reviews couldn't be read this time. Try again later.");

  const reviews = readReviews(items);
  log("review_brief_read", { briefId: job.id, runId: run.id, rows: items.length, reviews: reviews.length });
  if (reviews.length === 0) {
    throw new Explained("No 1 to 3 star reviews could be read. They may have none, or use a review app we can't read.");
  }
  if (reviews.length < REVIEW_BRIEF.minReviews) {
    throw new Explained(`Only ${reviews.length} unhappy ${reviews.length === 1 ? "review" : "reviews"} could be read. That is too few to say what customers complain about.`);
  }

  const brand = await getBrandProfile(job.brand_id);
  const themes = await sort(job, reviews, brand);
  if (themes.length === 0) throw new Explained(`We read ${reviews.length} unhappy reviews, and no complaint came up more than once.`);
  const ads = await getLatestAds(job.competitor_id, ADS_DAYS);
  return buildBrief(reviews, themes, ads.map((ad) => ad.hook).filter((hook) => hook !== null));
}

async function sort(job: BriefJob, reviews: Review[], brand: Awaited<ReturnType<typeof getBrandProfile>>) {
  const profile = brandBlock(brand);
  try {
    const { data, usage, model } = await geminiJsonWithUsage<unknown>(reviewPrompt(reviews, profile), REVIEW_SCHEMA, {
      system: REVIEW_SYSTEM,
      thinking: "low",
      maxOutputTokens: 4000,
    });
    await saveAiUse(job.brand_id, "review_brief", modelUse(model, usage));
    return readThemes(data, reviews, {
      posture: brand?.pricing_posture ?? null,
      stage: brand?.stage ?? null,
      ownHost: null,
      competitor: job.competitor_name,
      evidence: profile,
    });
  } catch (error) {
    if (error instanceof GeminiError && error.usage) await saveAiUse(job.brand_id, "review_brief", modelUse(modelFor("standard"), error.usage));
    throw error;
  }
}
