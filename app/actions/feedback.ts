"use server";

import { isDraftFeedback } from "@/lib/agent/draft";
import { requireUser } from "@/lib/dal";
import {
  CONTEXT_FIELDS,
  MAX_ANSWER_LENGTH,
  isChoice,
  isOutcome,
  isReason,
  isVerdict,
  type ContextField,
} from "@/lib/feedback";
import type { BrandProfile } from "@/lib/types/database";
import { createClient } from "@/lib/supabase/server";
import { userError } from "@/lib/user-messages";

export interface FeedbackResult {
  ok: boolean;
  error?: string;
}

/**
 * Record the operator's verdict on one alert's recommendation, replacing any
 * earlier one. The reason is optional and only kept with "not useful", so a
 * verdict changed from not useful to useful does not leave a stale reason behind.
 *
 * Runs under the operator's own session: the grants in 28 allow these columns
 * and nothing else.
 */
export async function submitFeedback(alertId: number, verdict: unknown, reason: unknown): Promise<FeedbackResult> {
  await requireUser();

  if (!Number.isInteger(alertId) || !isVerdict(verdict) || (reason != null && !isReason(reason))) {
    return { ok: false, error: "That feedback wasn't recognised." };
  }

  const supabase = await createClient();
  const { error } = await supabase
    .from("recommendation_feedback")
    .upsert(
      { alert_id: alertId, verdict, reason: verdict === "not_useful" ? (reason ?? null) : null },
      { onConflict: "alert_id" },
    );

  if (error) {
    return { ok: false, error: userError("submit_feedback_failed", error.message, "Couldn't save your feedback. Try again.", { alertId }) };
  }
  return { ok: true };
}

/**
 * Save the operator's answer to one follow-up question into their business
 * profile. An empty answer clears the field. Never touches the other fields.
 */
export async function saveContextAnswer(field: unknown, value: unknown): Promise<FeedbackResult> {
  await requireUser();

  if (typeof field !== "string" || !(CONTEXT_FIELDS as string[]).includes(field) || typeof value !== "string") {
    return { ok: false, error: "That answer wasn't recognised." };
  }
  const answer = value.trim();
  if (answer.length > MAX_ANSWER_LENGTH) {
    return { ok: false, error: `Keep the answer under ${MAX_ANSWER_LENGTH} characters.` };
  }

  const supabase = await createClient();
  const { data: existing, error: readError } = await supabase.from("brand_profile").select("id").limit(1).maybeSingle();
  if (readError) {
    return { ok: false, error: userError("save_context_answer_failed", readError.message, "Couldn't save your answer. Try again.", { field }) };
  }
  if (!existing) {
    return { ok: false, error: "Set up Store Setup first, then answers can be saved to it." };
  }

  const update: Pick<BrandProfile, ContextField> extends infer T ? Partial<T> : never = { [field as ContextField]: answer || null };
  const { error } = await supabase
    .from("brand_profile")
    .update(update)
    .eq("id", existing.id);

  if (error) {
    return { ok: false, error: userError("save_context_answer_failed", error.message, "Couldn't save your answer. Try again.", { field }) };
  }
  return { ok: true };
}

/**
 * Record what the operator did with one suggested option, replacing any earlier
 * choice for it. The option must be one the saved analysis actually offered, so
 * a stale or forged title cannot create feedback for an option that never existed.
 * A reason is kept only with a rejection, and a changed choice clears any outcome,
 * which belonged to the choice before.
 */
export async function submitOptionChoice(alertId: number, approach: unknown, choice: unknown, reason: unknown): Promise<FeedbackResult> {
  await requireUser();

  if (
    !Number.isInteger(alertId) ||
    typeof approach !== "string" ||
    !approach ||
    approach.length > 300 ||
    !isChoice(choice) ||
    (reason != null && !isReason(reason))
  ) {
    return { ok: false, error: "That feedback wasn't recognised." };
  }

  const supabase = await createClient();
  const { data: analysis, error: readError } = await supabase
    .from("alert_analyses")
    .select("alternatives")
    .eq("alert_id", alertId)
    .maybeSingle();
  if (readError) {
    return { ok: false, error: userError("submit_option_choice_failed", readError.message, "Couldn't save your feedback. Try again.", { alertId }) };
  }
  if (!analysis?.alternatives?.some((alternative) => alternative.approach === approach)) {
    return { ok: false, error: "That option is no longer on this alert. Reload and try again." };
  }

  const { error } = await supabase.from("option_feedback").upsert(
    {
      alert_id: alertId,
      approach,
      choice,
      reason: choice === "rejected" ? (reason ?? null) : null,
      outcome: null,
      chosen_at: choice === "chosen" ? new Date().toISOString() : null,
    },
    { onConflict: "alert_id,approach" },
  );
  if (error) {
    return { ok: false, error: userError("submit_option_choice_failed", error.message, "Couldn't save your feedback. Try again.", { alertId }) };
  }
  return { ok: true };
}

/** The operator's own later answer to "did it help?". Only possible for a chosen option. */
export async function submitOptionOutcome(alertId: number, approach: unknown, outcome: unknown): Promise<FeedbackResult> {
  await requireUser();

  if (!Number.isInteger(alertId) || typeof approach !== "string" || !approach || !isOutcome(outcome)) {
    return { ok: false, error: "That answer wasn't recognised." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("option_feedback")
    .update({ outcome })
    .eq("alert_id", alertId)
    .eq("approach", approach)
    .eq("choice", "chosen")
    .select("alert_id");
  if (error) {
    return { ok: false, error: userError("submit_option_outcome_failed", error.message, "Couldn't save your answer. Try again.", { alertId }) };
  }
  if (!data?.length) return { ok: false, error: "Choose this option first, then say whether it helped." };
  return { ok: true };
}

/** What the owner did with one channel draft. Later drafts are shown it (lib/agent/memory.ts). */
export async function submitDraftFeedback(draftId: unknown, feedback: unknown): Promise<FeedbackResult> {
  await requireUser();

  if (typeof draftId !== "string" || !draftId || !isDraftFeedback(feedback)) {
    return { ok: false, error: "That answer wasn't recognised." };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("channel_drafts")
    .update({ feedback, feedback_at: new Date().toISOString() })
    .eq("id", draftId)
    .select("id");
  if (error) {
    return { ok: false, error: userError("submit_draft_feedback_failed", error.message, "Couldn't save your answer. Try again.", { draftId }) };
  }
  if (!data?.length) return { ok: false, error: "That draft is no longer here. Reload and try again." };
  return { ok: true };
}
