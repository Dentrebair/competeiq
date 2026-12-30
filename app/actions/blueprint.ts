"use server";

import { setAutomaticChecks } from "@/app/actions/competitors";
import { isDraftFeedback } from "@/lib/agent/draft";
import { spendingStop } from "@/lib/agent/session";
import { readBrandProfile } from "@/lib/brand-profile";
import { requireUser } from "@/lib/dal";
import { isUuid } from "@/lib/ids";
import { isEarlyStage } from "@/lib/merchant-profile";
import { isPipelineLive } from "@/lib/pipeline-mode";
import { enqueue, isQueueConfigured } from "@/lib/queue/intake";
import { createClient } from "@/lib/supabase/server";
import type { Blueprint } from "@/lib/types/database";
import { QUEUE_NOT_CONFIGURED, userError } from "@/lib/user-messages";

/** Postgres unique_violation: one is already being built. */
const UNIQUE_VIOLATION = "23505";

export type BlueprintRequest = { blueprint: Blueprint | null; error: string | null; notice: string | null };

/**
 * Ask the worker to compare the competitors as they were last read. Starts no scrape.
 *
 * The same lock as the briefing: the row is opened first, and a unique index lets only
 * one be open at a time. The finished comparison reaches the page over Realtime.
 */
export async function requestBlueprint(): Promise<BlueprintRequest> {
  await requireUser();
  const refused = (error: string): BlueprintRequest => ({ blueprint: null, error, notice: null });

  const profile = await readBrandProfile();
  if (!profile?.stage) return refused("Finish Store setup first.");
  if (!isEarlyStage(profile.stage)) return refused("The Launch Blueprint is for stores that are new or under $1M a year.");
  if (!isQueueConfigured()) return refused(QUEUE_NOT_CONFIGURED);

  const supabase = await createClient();
  const stop = await spendingStop(supabase);
  if (stop) return refused(stop.error);

  await supabase.rpc("reap_stale_blueprints", {});
  const { data, error } = await supabase.from("blueprints").insert({ status: "generating" }).select("*").single();
  if (error?.code === UNIQUE_VIOLATION) {
    const { data: open } = await supabase.from("blueprints").select("*").eq("status", "generating").maybeSingle();
    return { blueprint: open as Blueprint | null, error: null, notice: null };
  }
  if (error || !data) return refused(userError("blueprint_lock_failed", error?.message, "Couldn't start the Blueprint. Try again."));

  const blueprint = data as Blueprint;
  try {
    const job = await enqueue("build_blueprint", { blueprintId: blueprint.id }, { singletonKey: blueprint.id });
    if (!job) throw new Error("build_blueprint was already queued for this row.");
  } catch (caught) {
    // Nothing was queued, so let go of the lock now instead of in 15 minutes.
    await supabase.rpc("reap_stale_blueprints", { max_age: "0 seconds" });
    return refused(userError("blueprint_enqueue_failed", caught, "Couldn't start the Blueprint. Try again."));
  }
  return {
    blueprint,
    error: null,
    notice: (await isPipelineLive()) ? null : "The background worker is paused, so this will start once it is switched on.",
  };
}

/**
 * "Start monitoring these stores": switch on automatic checks for the competitors the
 * Blueprint compared. Their last check is the starting point, so nothing is read again now
 * and the first automatic check already has something to compare with.
 */
export async function startMonitoringRivals(blueprintId: unknown): Promise<{ ok: boolean; error?: string; notice?: string }> {
  await requireUser();
  if (!isUuid(blueprintId)) return { ok: false, error: "That Blueprint is no longer here. Reload and try again." };

  const supabase = await createClient();
  const { data: blueprint, error } = await supabase.from("blueprints").select("report").eq("id", blueprintId).maybeSingle();
  if (error) return { ok: false, error: userError("read_blueprint_failed", error.message, "Couldn't load the Blueprint. Try again.", { blueprintId }) };
  const compared = (blueprint?.report?.rivals ?? []).map((rival) => rival.id).filter(isUuid);
  if (!compared.length) return { ok: false, error: "That Blueprint is no longer here. Reload and try again." };

  // One may have been deleted or paused since. Only what is still followed can be checked.
  const { data: rivals, error: listError } = await supabase.from("competitors").select("id, name").eq("active", true).in("id", compared);
  if (listError) return { ok: false, error: userError("read_competitors_failed", listError.message, "Couldn't load your competitors. Try again.", { blueprintId }) };
  if (!rivals?.length) return { ok: false, error: "You no longer follow any of these stores. Add them again on Competitors." };

  const notes: string[] = [];
  for (const rival of rivals) {
    const result = await setAutomaticChecks(rival.id, true);
    if (!result.ok) return { ok: false, error: `${rival.name}: ${result.error ?? "couldn't be switched on."}` };
    if (result.warning) notes.push(result.warning);
  }
  return { ok: true, notice: notes[0] };
}

/** What the owner did with the plan. The next version is told. */
export async function submitPlanFeedback(blueprintId: unknown, feedback: unknown): Promise<{ ok: boolean; error?: string }> {
  await requireUser();
  if (typeof blueprintId !== "string" || !blueprintId || !isDraftFeedback(feedback)) {
    return { ok: false, error: "That answer wasn't recognised." };
  }
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("blueprints")
    .update({ plan_feedback: feedback, plan_feedback_at: new Date().toISOString() })
    .eq("id", blueprintId)
    .not("plan", "is", null)
    .select("id");
  if (error) return { ok: false, error: userError("submit_plan_feedback_failed", error.message, "Couldn't save your answer. Try again.", { blueprintId }) };
  if (!data?.length) return { ok: false, error: "That plan is no longer here. Reload and try again." };
  return { ok: true };
}
