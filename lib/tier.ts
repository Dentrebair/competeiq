/**
 * Free-tier guardrails, protecting the Apify free plan's budget.
 *
 * No "server-only" marker and no imports — same reasoning as lib/signals.ts:
 * the Pricing page and the Competitors screen both need these numbers in the
 * browser bundle to explain *why* a limit is showing, not just enforce it.
 *
 * These only take effect once `pipeline_state.mode` is `live` — see
 * lib/pipeline-mode.ts. While `paused` (the default, and where a fresh
 * install starts), nothing here is enforced, so manual testing is never
 * throttled by limits meant for unattended production use.
 */

/** What the Pricing page says about the free tier. The limit that applies is each brand's own (supabase/36). */
export const FREE_TIER_MAX_COMPETITORS = 2;

/**
 * The fastest automatic checks can run: once a day. Always enforced, unlike the rest,
 * because schedules saved while paused start by themselves when the pipeline goes live.
 * Automatic checks are off for every competitor until switched on (supabase/32).
 */
export const FASTEST_CHECK_HOURS = 24;

/** Minimum time between "Run Now" clicks for the same competitor. */
export const FREE_TIER_RUN_NOW_COOLDOWN_HOURS = 24;
