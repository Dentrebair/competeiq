"use server";

import { revalidatePath } from "next/cache";

import { getBrand, requireUser } from "@/lib/dal";
import { isPipelineLive } from "@/lib/pipeline-mode";
import { enqueue, isQueueConfigured, setSchedule, clearSchedule } from "@/lib/queue/intake";
import { facebookPage } from "@/lib/ads/library";
import { isUuid } from "@/lib/ids";
import {
  checkScopeInput,
  scopeGap,
  scopeChanges,
  scopeToColumns,
  type ScopeColumns,
  type ScopeInput,
} from "@/lib/monitoring-scope";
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
import { RUN_NOW_COOLDOWN_HOURS } from "@/lib/quotas";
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
  /** Set when a competitor was added and its first check was queued, so its card can say so at once. */
  startedId?: string;
}

const EMPTY: CompetitorActionState = { ok: false, error: null, warning: null };

/**
 * Checks a person asked for collapse with each other, but not with a scheduled one still
 * waiting: that one is refused while automatic checks are off, and would take this with it.
 */
const manualKey = (competitorId: string) => `manual:${competitorId}`;

const SCHEDULE_FAILED = "The scheduler couldn't be reached.";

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
    supabase.from("competitors").select("id, active, auto_check").eq("id", competitorId).single(),
    supabase
      .from("signal_configs")
      .select("signal_type, frequency_hours, enabled")
      .eq("competitor_id", competitorId),
  ]);

  if (cErr || !competitor) {
    return { ok: false, error: userError("sync_schedule_failed", cErr?.message ?? "Competitor not found.", SCHEDULE_FAILED, { competitorId, stage: "read_competitor" }) };
  }
  if (sErr || !configs) {
    return { ok: false, error: userError("sync_schedule_failed", sErr?.message ?? "Could not read signal configs.", SCHEDULE_FAILED, { competitorId, stage: "read_configs" }) };
  }

  try {
    const schedule = scheduleFor(
      competitor,
      configs.map((c) => ({
        signal_type: c.signal_type as SignalType,
        frequency_hours: c.frequency_hours,
        enabled: c.enabled,
      })),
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
    return { ok: false, error: userError("sync_schedule_failed", error, SCHEDULE_FAILED, { competitorId, stage: "queue_write" }) };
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
 * Nothing is read from Apify until the owner has said which products to monitor, and
 * saving that choice is what starts the first check. After that it is checked only when
 * the owner asks, until they switch automatic checks on.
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
    if ((count ?? 0) >= ((await getBrand())?.maxCompetitors ?? 0)) return { ...EMPTY, error: await limitReached() };
  }

  const domain = deriveDomain(rawUrl);
  if (!domain || !normaliseStoreUrl(rawUrl)) {
    return { ...EMPTY, error: `"${rawUrl}" is not a valid URL.` };
  }

  const chosen = checkScopeInput(
    {
      choice: String(formData.get("products") ?? ""),
      custom: String(formData.get("products_custom") ?? ""),
      links: String(formData.get("products_links") ?? ""),
    },
    domain,
  );
  if (!chosen.ok) return { ...EMPTY, error: chosen.error };
  const gaps = [...picked].map((signal) => scopeGap(signal, chosen.scope.mode));
  if (choseSignals && gaps.length && gaps.every(Boolean)) {
    return { ...EMPTY, error: `${gaps[0]}. Choose another signal, or the whole store.` };
  }

  const read = await readStore(rawUrl);
  if (!read || !read.reachable) {
    return { ...EMPTY, error: read?.note ?? `"${rawUrl}" could not be reached. Check the address.` };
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
    .insert({ name, domain, url, ...scopeToColumns(chosen.scope) })
    .select("id")
    .single();

  if (error || !competitor) {
    if (error?.code === UNIQUE_VIOLATION) {
      return { ...EMPTY, error: `${domain} is already being monitored.` };
    }
    // Two added at once: the count above let both through, and the database did not.
    if (error?.message.includes("competitor_limit_reached")) return { ...EMPTY, error: await limitReached() };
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
      warning: userError("seed_signals_failed", seedError.message, `${name} was saved, but what to watch could not be set up. Delete it and add it again.`, {
        competitorId: competitor.id,
      }),
    };
  }

  const synced = await syncCompetitorSchedule(competitor.id);
  const first = synced.ok ? await startFirstCheck(competitor.id, name) : null;
  revalidatePath("/competitors");

  return {
    ok: true,
    error: null,
    warning: !synced.ok
      ? `${name} was saved, but the schedule could not be set: ${synced.error} Pausing and resuming it will retry.`
      : (first?.warning ?? compatWarning),
    ...(first?.started ? { startedId: competitor.id } : {}),
  };
}

/** Null when the competitor is this brand's, or what to say when it is not. */
async function notOurs(supabase: Awaited<ReturnType<typeof createClient>>, competitorId: string): Promise<string | null> {
  const { data, error } = await supabase.from("competitors").select("id").eq("id", competitorId).maybeSingle();
  if (error) return userError("read_competitor_failed", error.message, "Couldn't load that competitor. Try again.", { competitorId });
  return data ? null : "That competitor does not exist.";
}

async function limitReached(): Promise<string> {
  const limit = (await getBrand())?.maxCompetitors ?? 0;
  return `You can monitor up to ${limit} ${limit === 1 ? "competitor" : "competitors"} at once. Delete one to add another.`;
}

/**
 * Take one of the brand's checks for today (supabase/36), or say why not. Counted in the
 * database, so deleting a competitor and adding it again does not hand the check back.
 */
async function claimCheck(): Promise<string | null> {
  if (!(await isPipelineLive())) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("claim_check");
  if (error) return userError("claim_check_failed", error.message, "Couldn't check today's limit. Try again in a moment.");
  return data ? null : "You have used today's checks. The count resets at midnight UTC.";
}

/**
 * The first check of a new competitor. Not subject to the Run Now cooldown: there is
 * no earlier run to wait on. A paused pipeline keeps the job, so say it is waiting
 * rather than let the card look as if it were running.
 */
async function startFirstCheck(competitorId: string, name: string): Promise<{ started: boolean; warning: string | null }> {
  const refused = await claimCheck();
  if (refused) return { started: false, warning: `${name} was saved, but its first check hasn't started. ${refused}` };
  try {
    await enqueue("start_scrape", { competitorId, trigger: "manual" }, { singletonKey: manualKey(competitorId) });
  } catch (error) {
    return {
      started: false,
      warning: userError("first_check_failed", error, `${name} was saved, but its first check couldn't start. Use Run now on its card.`, { competitorId }),
    };
  }
  if (await isPipelineLive()) return { started: true, warning: null };
  return {
    started: false,
    warning: `${name} was saved. Monitoring is switched off, so its first check will run when it is switched on.`,
  };
}

/**
 * Change which products of a competitor are monitored. Applies from the next check:
 * the worker picks the products afresh whenever a choice is saved.
 */
export async function updateMonitoringScope(competitorId: string, input: ScopeInput): Promise<CompetitorActionState> {
  await requireUser();
  if (!isUuid(competitorId)) return { ...EMPTY, error: "That competitor does not exist." };

  const supabase = await createClient();
  const { data: competitor, error: readError } = await supabase
    .from("competitors")
    .select("domain, scope_mode, scope_limit, scope_handles")
    .eq("id", competitorId)
    .maybeSingle();
  if (readError) {
    return { ...EMPTY, error: userError("read_scope_failed", readError.message, "Couldn't load that competitor. Try again.", { competitorId }) };
  }
  if (!competitor) return { ...EMPTY, error: "That competitor does not exist." };

  const chosen = checkScopeInput(input, competitor.domain);
  if (!chosen.ok) return { ...EMPTY, error: chosen.error };
  if (!scopeChanges(competitor as ScopeColumns, chosen.scope)) return { ok: true, error: null, warning: null };

  const { error } = await supabase.from("competitors").update(scopeToColumns(chosen.scope)).eq("id", competitorId);
  if (error) {
    return { ...EMPTY, error: userError("update_scope_failed", error.message, "Couldn't save that choice. Try again.", { competitorId }) };
  }

  revalidatePath("/competitors");
  return { ok: true, error: null, warning: null };
}

/**
 * Save the competitor's Facebook page, which is where their ads are looked up. Empty clears
 * it, and the page is then looked for on their own website (worker/meta-ads.ts).
 */
export async function setFacebookPage(competitorId: string, input: unknown): Promise<CompetitorActionState> {
  await requireUser();
  if (!isUuid(competitorId)) return { ...EMPTY, error: "That competitor does not exist." };
  const typed = typeof input === "string" ? input.trim() : "";
  const page = typed ? facebookPage(typed) : null;
  if (typed && !page) return { ...EMPTY, error: "That isn't a Facebook page address. It looks like facebook.com/theirbrand." };

  const supabase = await createClient();
  const { data, error } = await supabase.from("competitors").update({ facebook_page_url: page }).eq("id", competitorId).select("id");
  if (error) {
    return { ...EMPTY, error: userError("set_facebook_page_failed", error.message, "Couldn't save that page. Try again.", { competitorId }) };
  }
  if (!data?.length) return { ...EMPTY, error: "That competitor does not exist." };
  revalidatePath("/competitors");
  return { ok: true, error: null, warning: null };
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

/** Switch a competitor's automatic checks on or off. Off is the default, and Run now works either way. */
export async function setAutomaticChecks(competitorId: string, on: boolean): Promise<CompetitorActionState> {
  await requireUser();
  if (!isUuid(competitorId)) return { ...EMPTY, error: "That competitor does not exist." };
  if (typeof on !== "boolean") return { ...EMPTY, error: "Automatic checks can only be on or off." };

  const supabase = await createClient();
  const { error } = await supabase.from("competitors").update({ auto_check: on }).eq("id", competitorId);
  if (error) {
    return { ...EMPTY, error: userError("set_automatic_checks_failed", error.message, "Couldn't change automatic checks. Try again.", { competitorId }) };
  }

  const synced = await syncCompetitorSchedule(competitorId);
  revalidatePath("/competitors");
  revalidatePath("/");

  // Off needs no warning: the worker refuses a leftover schedule by itself.
  if (!on) return { ok: true, error: null, warning: null };
  return {
    ok: true,
    error: null,
    warning: !synced.ok
      ? `Saved, but the schedule could not be set: ${synced.error} Switching it off and on again will retry.`
      : (await isPipelineLive())
        ? null
        : "Saved. Monitoring is switched off, so automatic checks will start when it is switched on.",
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
 * The cooldown is a separate, coarser check on top of that: once
 * live, at most one Run Now per competitor per
 * RUN_NOW_COOLDOWN_HOURS, checked against the last row in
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

  // The queue does not know whose competitor an id is, so this has to. Row-level security
  // makes another brand's competitor look the same as one that does not exist.
  const supabase = await createClient();
  const missing = await notOurs(supabase, competitorId);
  if (missing) return { ...EMPTY, error: missing };

  if (await isPipelineLive()) {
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
      if (elapsedHours < RUN_NOW_COOLDOWN_HOURS) {
        const remaining = Math.ceil(RUN_NOW_COOLDOWN_HOURS - elapsedHours);
        return {
          ...EMPTY,
          error: `Run now works once every ${RUN_NOW_COOLDOWN_HOURS} hours for each competitor. Try again in about ${remaining}h.`,
        };
      }
    }
  }

  const refused = await claimCheck();
  if (refused) return { ...EMPTY, error: refused };

  try {
    await enqueue("start_scrape", { competitorId, signalTypes, trigger: "manual" }, { singletonKey: manualKey(competitorId) });
    return { ok: true, error: null, warning: null };
  } catch (error) {
    return { ...EMPTY, error: userError("run_competitor_now_failed", error, "Couldn't start the check. Try again in a moment.", { competitorId }) };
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
  if (!isUuid(competitorId)) return { ...EMPTY, error: "That competitor does not exist." };

  // Before its schedule is touched: clearing one goes around row-level security.
  const supabase = await createClient();
  const missing = await notOurs(supabase, competitorId);
  if (missing) return { ...EMPTY, error: missing };

  if (isQueueConfigured()) {
    try {
      await clearSchedule("start_scrape", competitorId);
    } catch (error) {
      return { ...EMPTY, error: userError("delete_competitor_clear_schedule_failed", error, "Couldn't stop its schedule, so nothing was deleted. Try again.", { competitorId }) };
    }
  }

  const { error } = await supabase.from("competitors").delete().eq("id", competitorId);

  if (error) {
    return { ...EMPTY, error: userError("delete_competitor_failed", error.message, "Couldn't delete that competitor. Try again.", { competitorId }) };
  }

  revalidatePath("/competitors");
  return { ok: true, error: null, warning: null };
}
