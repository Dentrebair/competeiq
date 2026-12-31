/**
 * Limits that are the same for every brand. How much each brand may use (competitors, checks,
 * AI, ad checks, review briefs) is on `brands` (supabase/36 and 37), so it can be changed for
 * one brand without a deploy. No imports, so the browser can explain a limit as well.
 */

/**
 * The fastest automatic checks can run: once a day. Always enforced, because schedules saved
 * while the pipeline is paused start by themselves when it goes live. Automatic checks are
 * off for every competitor until switched on (supabase/32).
 */
export const AUTOMATIC_CHECK_HOURS = 24;

/** Time between two presses of Run now for one competitor. Applies once the pipeline is live. */
export const RUN_NOW_COOLDOWN_HOURS = 24;

export const AD_CHECK = {
  /** On Apify's free plan an ad costs $0.0058 to read, so this is about 17 cents. */
  maxAds: 30,
  maxUsd: 0.2,
  timeoutSeconds: 90,
} as const;

export const REVIEW_BRIEF = {
  /** Only 1 to 3 star reviews are asked for, at $0.001 each on the free plan. */
  maxReviews: 50,
  maxUsd: 0.06,
  timeoutSeconds: 240,
  /** Fewer than this says nothing about what customers complain of. */
  minReviews: 5,
  refreshDays: 30,
} as const;

/** Reddit and video ads for a review brief, read through ScrapeCreators. */
export const SOCIAL = {
  /** One brief needs seven: two for Reddit, two to find their ads, one for each video. */
  maxCredits: 10,
  /** $47 for 25,000 (checked 2026-12-31). */
  usdPerCredit: 0.00188,
  maxVideos: 3,
  /** They stop a request at 30 seconds themselves. */
  timeoutSeconds: 35,
  /** For all of them together, so there is time left in the job for the reviews and the AI. */
  totalSeconds: 150,
  retryAfterMs: 2_000,
  /** A transcript read this recently is handed back for nothing. */
  cache: "14d",
  /** With fewer people than this on Reddit, their own reviews are read as well. */
  minPeople: 5,
} as const;

/** Asking an owner how an alert went: once, a day after they did something with it. */
export const CHECK_IN = {
  afterHours: 24,
  /** Later than this they will not remember, so it is dropped. */
  untilHours: 72,
  /** Several waiting are asked about in one message, and a brand gets one such message a day. */
  hoursBetweenMessages: 20,
  maxPerMessage: 5,
} as const;
