import type { Job } from "pg-boss";

import { GeminiError, geminiJsonWithUsage, isGeminiConfigured, modelFor } from "@/lib/gemini";
import { modelUse } from "@/lib/model-cost";
import { brandBlock } from "@/lib/pipeline/digest-request";
import type { JobData } from "@/lib/queue/jobs";
import { REVIEW_BRIEF, SOCIAL } from "@/lib/quotas";
import { REVIEW_SCHEMA, REVIEW_SYSTEM, buildBrief, readReviews, readThemes, reviewPrompt, type Review, type ReviewBrief, type ReviewTheme } from "@/lib/reviews/brief";
import type { SpokenLine } from "@/lib/reviews/spoken";
import { peopleIn, reviewVoices, type Voice } from "@/lib/reviews/voices";

import { getLatestAds } from "../db/ads";
import { runToEnd } from "../apify";
import { getBrandProfile } from "../db";
import { askReddit, hearTheirAds } from "../listen";
import { log, logError } from "../log";
import { finishBrief, getBriefJob, saveBriefRun, type BriefJob } from "../db/reviews";
import { canListen, socialReader } from "../scrape-creators";
import { saveAiUse, savePaidLookup, saveSocialReads } from "../spend";

const SCRAPER = "jvon~shopify-reviews-scraper";
const ADS_DAYS = 30;

/** Said to the owner as it is. Anything else that goes wrong is only logged. */
class Explained extends Error {}

/**
 * What one competitor promises in its video ads, beside what unhappy buyers say on Reddit and
 * in its 1 to 3 star reviews.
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

type Brand = Awaited<ReturnType<typeof getBrandProfile>>;

async function write(job: BriefJob): Promise<ReviewBrief> {
  if (!isGeminiConfigured()) throw new Explained("AI isn't set up on the server yet, so there is nobody to sort what buyers say.");
  // Before the first paid read, so a second try never pays again. Replaced by the reviews run if there is one.
  await saveBriefRun(job.id, `social:${job.id}`);

  const brand = await getBrandProfile(job.brand_id);
  const { reddit: said, spoken } = await listen(job);
  const reddit = said ?? [];
  const enough = peopleIn(reddit) >= SOCIAL.minPeople;
  let voices = reddit;
  let themes = enough ? await sort(job, voices, spoken, brand) : [];
  if (themes.length === 0) {
    // Too quiet on Reddit, or nothing there that people agree on: their own reviews as well.
    voices = [...reddit, ...reviewVoices(await readTheirReviews(job))];
    enoughToSay(voices, said !== null);
    themes = await sort(job, voices, spoken, brand);
  }
  if (themes.length === 0) throw new Explained(`We read what ${peopleIn(voices)} people wrote, and no complaint came up more than once.`);

  const ads = spoken.length ? [] : await getLatestAds(job.competitor_id, ADS_DAYS);
  return buildBrief(voices, themes, ads.map((ad) => ad.hook).filter((hook) => hook !== null));
}

/** Reddit, or null when it was not read, and their video ads. Neither ever stops the brief. */
async function listen(job: BriefJob): Promise<{ reddit: Voice[] | null; spoken: SpokenLine[] }> {
  if (!canListen()) return { reddit: null, spoken: [] };
  const reader = socialReader();
  const store = { name: job.competitor_name, url: job.url, facebookPage: job.facebook_page_url };
  let reddit: Voice[] | null = null;
  try {
    reddit = await askReddit(store, reader);
    return { reddit, spoken: await hearTheirAds(store, reader) };
  } catch (error) {
    logError("social_listen_failed", error, { briefId: job.id });
    return { reddit, spoken: [] };
  } finally {
    await saveSocialReads(job.brand_id, job.id, reader.credits());
  }
}

/** Their 1 to 3 star reviews, or none when they could not be read. */
async function readTheirReviews(job: BriefJob): Promise<Review[]> {
  const { run, items } = await runToEnd<unknown>(
    SCRAPER,
    { storeUrl: job.url, providerMode: "auto_best", maxReviews: REVIEW_BRIEF.maxReviews, sortBy: "newest", minRating: 1, maxRating: 3, includeProductContext: true },
    { label: "a reviews check", timeoutSeconds: REVIEW_BRIEF.timeoutSeconds, maxUsd: REVIEW_BRIEF.maxUsd, onStart: (id) => saveBriefRun(job.id, id) },
  );
  await savePaidLookup(job.brand_id, "reviews", run.id);
  if (run.status !== "SUCCEEDED") throw new Explained("Their reviews couldn't be read this time. Try again later.");
  const reviews = readReviews(items);
  log("review_brief_read", { briefId: job.id, runId: run.id, rows: items.length, reviews: reviews.length });
  return reviews;
}

function enoughToSay(voices: Voice[], redditRead: boolean): void {
  const people = peopleIn(voices);
  const reddit = voices.some(({ source }) => source === "reddit");
  if (people === 0) {
    throw new Explained(`${redditRead ? "Nobody on Reddit names this store, and no" : canListen() ? "Reddit couldn't be read this time, and no" : "No"} 1 to 3 star reviews could be read. They may have none, or use a review app we can't read.`);
  }
  if (people < REVIEW_BRIEF.minReviews) {
    const found = reddit ? `Only ${people} ${people === 1 ? "person" : "people"} could be found writing about them` : `Only ${people} unhappy ${people === 1 ? "review" : "reviews"} could be read`;
    throw new Explained(`${found}. That is too few to say what customers complain about.`);
  }
}

async function sort(job: BriefJob, voices: Voice[], spoken: SpokenLine[], brand: Brand): Promise<ReviewTheme[]> {
  const profile = brandBlock(brand);
  try {
    const { data, usage, model } = await geminiJsonWithUsage<unknown>(reviewPrompt(voices, spoken, profile), REVIEW_SCHEMA, {
      system: REVIEW_SYSTEM,
      thinking: "low",
      maxOutputTokens: 4000,
    });
    await saveAiUse(job.brand_id, "review_brief", modelUse(model, usage));
    return readThemes(data, voices, spoken, {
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
