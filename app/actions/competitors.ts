"use server";

import { revalidatePath } from "next/cache";

import { requireUser } from "@/lib/dal";
import { isPipelineLive } from "@/lib/pipeline-mode";
import { enqueue, isQueueConfigured, setSchedule, clearSchedule } from "@/lib/queue/intake";
import { isUuid } from "@/lib/ids";
import { isSchedulableFrequency, scheduleFor } from "@/lib/scheduling";
import { BLOCKED_RUN_PREFIX } from "@/lib/scrape-runs";
import {
  DEFAULT_FREQUENCY_HOURS,
  SIGNAL_TYPES,
  isKnownSignalType,
  isSignalLive,
  type SignalType,
} from "@/lib/signals";
import { checkShopifyCompat } from "@/lib/store-compat";
import { isPipelineMonitorable, normaliseStoreUrl, readStore } from "@/lib/store-reader";
import { createClient } from "@/lib/supabase/server";
import {
  FREE_TIER_CADENCE_HOURS,
  FREE_TIER_MAX_COMPETITORS,
  FREE_TIER_RUN_NOW_COOLDOWN_HOURS,
} from "@/lib/tier";
import { QUEUE_NOT_CONFIGURED, userError } from "@/lib/user-messages";

export interface CompetitorActionState {
  ok: boolean;
  /** Hard failure — nothing was saved. */
  error: string | null;
  /**
   * Saved to Supabase, but the schedule sync did not land. The competitor
   * exists and is editable; it simply is not scheduled to scrape yet.
   */
  warning: string | null;
  /**
   * Set only when `error` is specifically "reachable, but not a Shopify
   * store" — distinct from an unreachable/malformed URL, which has no
   * alternatives worth offering. The UI uses this to trigger
   * `suggestAlternativesFor` rather than parsing the error string.
   */
  notShopify?: boolean;
}

const EMPTY: CompetitorActionState = { ok: false, error: null, warning: null };

/** Postgres unique_violation. */
const UNIQUE_VIOLATION = "23505";

/**
 * Derive a bare domain from a URL, so the operator only has to paste one thing.
 * Returns null when the input is not parseable as a URL.
 */
function deriveDomain(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.includes("://") ? rawUrl : `https://${rawUrl}`);
    return parsed.hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Reconcile a competitor's pg-boss schedule with its current desired state —
 * replaces n8n's Config Loader (ADR-0005). Always reads the competitor's full
 * current state back out of Supabase rather than trusting the caller, since
 * "should this be scheduled, and how often" depends on all seven signals plus
 * `active`, not just whatever one field just changed.
 *
 * One schedule per competitor (not one per signal, unlike n8n's Apify
 * Schedules) — a single scrape produces price, catalog and promo signals
 * together, so there is nothing to gain from scheduling them separately.
 */
async function syncCompetitorSchedule(
  competitorId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!isQueueConfigured()) {
    return { ok: false, error: QUEUE_NOT_CONFIGURED };
  }

  const supabase = await createClient();

  const [{ data: competitor, error: cErr }, { data: configs, error: sErr }] = await Promise.all([
    supabase.from("competitors").select("id, active").eq("id", competitorId).single(),
    supabase
      .from("signal_configs")
      .select("signal_type, frequency_hours, enabled")
      .eq("competitor_id", competitorId),
  ]);

  if (cErr || !competitor) {
    const message = cErr?.message ?? "Competitor not found.";
    console.error(JSON.stringify({ event: "sync_schedule_failed", competitorId, stage: "read_competitor", error: message }));
    return { ok: false, error: message };
  }
  if (sErr || !configs) {
    const message = sErr?.message ?? "Could not read signal configs.";
    console.error(JSON.stringify({ event: "sync_schedule_failed", competitorId, stage: "read_configs", error: message }));
    return { ok: false, error: message };
  }

  try {
    const schedule = scheduleFor(
      competitor.active,
      configs.map((c) => ({
        signal_type: c.signal_type as SignalType,
        frequency_hours: c.frequency_hours,
        enabled: c.enabled,
      })),
      (await isPipelineLive()) ? FREE_TIER_CADENCE_HOURS : undefined,
    );

    if (schedule) {
      await setSchedule(
        "start_scrape",
        competitorId,
        schedule.cron,
        { competitorId },
        { singletonKey: competitorId },
      );
    } else {
      await clearSchedule("start_scrape", competitorId);
    }
    return { ok: true };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not sync the schedule.";
    console.error(JSON.stringify({ event: "sync_schedule_failed", competitorId, stage: "queue_write", error: message }));
    return { ok: false, error: message };
  }
}

/**
 * Add a competitor and seed a config row for every signal.
 *
 * Order matters, and the failure mode is deliberate: Supabase first, the
 * schedule sync second. If the sync fails we keep the competitor and report a
 * warning rather than rolling back — a competitor that exists but is not yet
 * scheduled is recoverable (pause and resume it, or change a signal, and the schedule is
 * written again), whereas losing the
 * operator's typed input to a transient queue error is not.
 *
 * Validation runs in two stages before any of that, because "wrong URL" and
 * "real site, wrong platform" are different problems with different fixes:
 *
 *  1. Format + reachability (`deriveDomain`, then an actual fetch via
 *     `readStore`) — catches typos and dead links instantly.
 *  2. Platform compatibility (`isPipelineMonitorable`) — the worker's Apify
 *     actor only reads Shopify stores, so a real, live, non-Shopify site is
 *     rejected here rather than silently never producing a signal three days
 *     from now. `notShopify: true` on the result tells the UI to offer
 *     same-category alternatives instead of just showing an error.
 */
export async function addCompetitor(
  _prev: CompetitorActionState,
  formData: FormData,
): Promise<CompetitorActionState> {
  await requireUser();

  const name = String(formData.get("name") ?? "").trim();
  const rawUrl = String(formData.get("url") ?? "").trim();

  if (!name || !rawUrl) {
    return { ...EMPTY, error: "Name and URL are both required." };
  }

  // Present only when the operator picked signals (Store Setup). The plain Add
  // Competitor form sends none and keeps seeding every signal, as it always has.
  const pickedRaw = formData.getAll("signals").map(String);
  const picked = new Set<SignalType>();
  for (const value of pickedRaw) {
    if (!isKnownSignalType(value) || !isSignalLive(value)) {
      return { ...EMPTY, error: `"${value}" is not a signal that can be monitored.` };
    }
    picked.add(value);
  }
  const choseSignals = pickedRaw.length > 0;

  const supabase = await createClient();

  if (await isPipelineLive()) {
    const { count } = await supabase.from("competitors").select("id", { count: "exact", head: true });
    if ((count ?? 0) >= FREE_TIER_MAX_COMPETITORS) {
      return {
        ...EMPTY,
        error: `The free tier can monitor at most ${FREE_TIER_MAX_COMPETITORS} competitors at once.`,
      };
    }
  }

  const domain = deriveDomain(rawUrl);
  if (!domain || !normaliseStoreUrl(rawUrl)) {
    return { ...EMPTY, error: `"${rawUrl}" is not a valid URL.` };
  }

  const read = await readStore(rawUrl);
  if (!read || !read.reachable) {
    return { ...EMPTY, error: read?.note ?? `"${rawUrl}" could not be reached — check the address.` };
  }
  if (!isPipelineMonitorable(read)) {
    return {
      ...EMPTY,
      error: `${read.note} This product can currently only monitor Shopify stores.`,
      notShopify: true,
    };
  }

  // The same pre-check the worker runs before every scrape, so a store that
  // cannot be read is refused here rather than saved and then failing. Only a
  // hard failure stops the add; a bot-protection warning does not (see
  // lib/store-compat.ts), and is passed back to the operator instead.
  let compatWarning: string | null = null;
  try {
    const compat = await checkShopifyCompat(read.url);
    if (compat.status === "blocked") {
      return { ...EMPTY, error: compat.reasons[0] ?? `${domain} cannot be monitored.` };
    }
    if (compat.status === "warning") compatWarning = compat.reasons[0] ?? null;
  } catch {
    // Our own network failing says nothing certain about the store.
  }

  // Normalise so the stored URL always has a scheme.
  const url = rawUrl.includes("://") ? rawUrl : `https://${rawUrl}`;

  const { data: competitor, error } = await supabase
    .from("competitors")
    .insert({ name, domain, url })
    .select("id")
    .single();

  if (error || !competitor) {
    if (error?.code === UNIQUE_VIOLATION) {
      return { ...EMPTY, error: `${domain} is already being monitored.` };
    }
    return { ...EMPTY, error: userError("add_competitor_failed", error?.message, "Couldn't save that competitor. Try again.") };
  }

  const { error: seedError } = await supabase.from("signal_configs").insert(
    SIGNAL_TYPES.map((signalType) => ({
      competitor_id: competitor.id,
      signal_type: signalType,
      frequency_hours: DEFAULT_FREQUENCY_HOURS[signalType],
      // A signal nothing collects yet is seeded off: an enabled row would be
      // counted as monitored coverage that does not exist.
      enabled: choseSignals ? picked.has(signalType) : isSignalLive(signalType),
    })),
  );

  if (seedError) {
    return {
      ok: true,
      error: null,
      warning: `${name} was saved, but its signals could not be created: ${seedError.message}`,
    };
  }

  const synced = await syncCompetitorSchedule(competitor.id);
  revalidatePath("/competitors");

  return {
    ok: true,
    error: null,
    warning: synced.ok
      ? compatWarning
      : `${name} was saved, but the schedule could not be set: ${synced.error} Pausing and resuming it will retry.`,
  };
}

/** Change one signal's cadence or on/off state, then resync the competitor's schedule. */
export async function updateSignalConfig(
  competitorId: string,
  signalType: SignalType,
  patch: { frequency_hours?: number; enabled?: boolean },
): Promise<CompetitorActionState> {
  await requireUser();

  // Validated before anything is written. The database only bounds the range, so
  // a value like 30 would be stored and then fail at scheduling time, leaving a
  // saved cadence that never takes effect.
  if (!isUuid(competitorId)) return { ...EMPTY, error: "That competitor does not exist." };
  if (!isKnownSignalType(signalType)) return { ...EMPTY, error: `"${signalType}" is not a signal.` };

  const update: { frequency_hours?: number; enabled?: boolean } = {};
  if (patch.frequency_hours !== undefined) {
    if (!isSchedulableFrequency(patch.frequency_hours)) {
      return {
        ...EMPTY,
        error: "Choose a whole number of hours between 1 and 168 that is under a day or a whole number of days.",
      };
    }
    update.frequency_hours = patch.frequency_hours;
  }
  if (patch.enabled !== undefined) {
    if (typeof patch.enabled !== "boolean") return { ...EMPTY, error: "enabled must be true or false." };
    update.enabled = patch.enabled;
  }
  if (Object.keys(update).length === 0) return { ...EMPTY, error: "Nothing to change." };

  const supabase = await createClient();
  const { error } = await supabase
    .from("signal_configs")
    .update(update)
    .eq("competitor_id", competitorId)
    .eq("signal_type", signalType);

  if (error) {
    return { ...EMPTY, error: userError("update_signal_config_failed", error.message, "Couldn't save that change. Try again.", { competitorId }) };
  }

  const synced = await syncCompetitorSchedule(competitorId);
  revalidatePath("/competitors");

  return {
    ok: true,
    error: null,
    warning: synced.ok ? null : `Saved, but the schedule could not be updated: ${synced.error} Pausing and resuming it will retry.`,
  };
}

/**
 * Pause or resume a competitor.
 *
 * This is the everyday alternative to deleting (`deleteCompetitor` is for
 * "added by mistake"). Pausing clears the pg-boss schedule immediately,
 * since the entire point of pausing is that scraping stops now.
 */
export async function setCompetitorActive(
  competitorId: string,
  active: boolean,
): Promise<CompetitorActionState> {
  await requireUser();

  const supabase = await createClient();
  const { error } = await supabase
    .from("competitors")
    .update({ active })
    .eq("id", competitorId);

  if (error) {
    return { ...EMPTY, error: userError("set_competitor_active_failed", error.message, "Couldn't update that competitor. Try again.", { competitorId }) };
  }

  const synced = await syncCompetitorSchedule(competitorId);
  revalidatePath("/competitors");

  return {
    ok: true,
    error: null,
    warning: synced.ok
      ? null
      : `${active ? "Resumed" : "Paused"}, but the schedule could not be updated: ${synced.error} Pausing and resuming it will retry.`,
  };
}

/**
 * Run Now — replaces n8n's Manual Trigger. Enqueues the same start_scrape
 * job the competitor's own schedule would fire, immediately.
 *
 * `signalTypes`, when given, restricts this run to evaluating only those
 * signals — the picker the operator sees before confirming. Omitted means
 * every enabled live signal, same as before the picker existed.
 *
 * Deliberately not deduped beyond the queue's own "short" policy (at most one
 * start_scrape waiting per competitor) — a second click while one is already
 * queued collapses harmlessly rather than erroring.
 *
 * The free-tier cooldown is a separate, coarser check on top of that: once
 * live, at most one Run Now per competitor per
 * FREE_TIER_RUN_NOW_COOLDOWN_HOURS, checked against the last row in
 * scrape_runs regardless of how it started (schedule or a previous Run Now).
 */
export async function runCompetitorNow(
  competitorId: string,
  signalTypes?: SignalType[],
): Promise<CompetitorActionState> {
  await requireUser();

  // Both end up in a queued job, so check them before they are queued: a bad id
  // would fail inside the worker and be retried, and an unknown signal would
  // silently filter every alert out of the run.
  if (!isUuid(competitorId)) return { ...EMPTY, error: "That competitor does not exist." };
  if (signalTypes !== undefined) {
    if (signalTypes.length === 0) return { ...EMPTY, error: "Choose at least one signal to check." };
    const bad = signalTypes.find((signal) => !isKnownSignalType(signal) || !isSignalLive(signal));
    if (bad !== undefined) return { ...EMPTY, error: `"${bad}" cannot be checked.` };
  }

  if (!isQueueConfigured()) {
    return { ...EMPTY, error: QUEUE_NOT_CONFIGURED };
  }

  if (await isPipelineLive()) {
    const supabase = await createClient();
    const { data: lastRun } = await supabase
      .from("scrape_runs")
      .select("started_at")
      .eq("competitor_id", competitorId)
      // A run the pre-check refused cost nothing, so it must not lock Run Now.
      .not("run_id", "like", `${BLOCKED_RUN_PREFIX}%`)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (lastRun) {
      const elapsedHours = (Date.now() - new Date(lastRun.started_at).getTime()) / 3_600_000;
      if (elapsedHours < FREE_TIER_RUN_NOW_COOLDOWN_HOURS) {
        const remaining = Math.ceil(FREE_TIER_RUN_NOW_COOLDOWN_HOURS - elapsedHours);
        return {
          ...EMPTY,
          error: `Run Now is limited to once every ${FREE_TIER_RUN_NOW_COOLDOWN_HOURS}h on the free tier — try again in about ${remaining}h.`,
        };
      }
    }
  }

  try {
    await enqueue("start_scrape", { competitorId, signalTypes }, { singletonKey: competitorId });
    return { ok: true, error: null, warning: null };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not queue the scrape.";
    return { ...EMPTY, error: userError("run_competitor_now_failed", message, "Couldn't start the check. Try again in a moment.", { competitorId }) };
  }
}

/**
 * Hard delete. The everyday action is still pausing (setCompetitorActive) —
 * this is for when a competitor was added by mistake or is gone for good.
 *
 * Schedule cleared first, deliberately: a delete that races a queued
 * start_scrape would otherwise leave an orphaned schedule cron-ing forever
 * against a competitor id that no longer resolves (see CLAUDE.md, "Who owns
 * which column"). alerts.competitor_id and competitor_products cascade
 * correctly as of supabase/11-run-progress-and-delete.sql — alerts survive
 * with competitor_id set to null (they keep their own competitor_name),
 * everything else the worker owns is deleted along with the competitor.
 */
export async function deleteCompetitor(competitorId: string): Promise<CompetitorActionState> {
  await requireUser();

  if (isQueueConfigured()) {
    try {
      await clearSchedule("start_scrape", competitorId);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not clear the schedule.";
      console.error(JSON.stringify({ event: "delete_competitor_clear_schedule_failed", competitorId, error: message }));
      return { ...EMPTY, error: "Couldn't stop its schedule, so nothing was deleted. Try again." };
    }
  }

  const supabase = await createClient();
  const { error } = await supabase.from("competitors").delete().eq("id", competitorId);

  if (error) {
    return { ...EMPTY, error: userError("delete_competitor_failed", error.message, "Couldn't delete that competitor. Try again.", { competitorId }) };
  }

  revalidatePath("/competitors");
  return { ok: true, error: null, warning: null };
}
