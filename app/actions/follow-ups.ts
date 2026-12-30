"use server";

import { requireUser } from "@/lib/dal";
import { isAlertAction } from "@/lib/follow-up";
import { createClient } from "@/lib/supabase/server";
import { isUuid } from "@/lib/ids";

/** Postgres unique_violation: something was already noted for this alert. */
const UNIQUE_VIOLATION = "23505";

/**
 * Note the first thing an owner did with an alert, which is what a later "how did it go?"
 * is based on. Never gets in their way: a failure is logged, and they are not told.
 */
export async function noteAction(alertId: unknown, action: unknown, draftId?: unknown): Promise<void> {
  await requireUser();
  if (!Number.isSafeInteger(alertId) || !isAlertAction(action)) return;
  const id = alertId as number;
  const draft = isUuid(draftId) ? draftId : null;

  const supabase = await createClient();
  const { error } = await supabase.from("alert_follow_ups").insert({ alert_id: id, first_action: action, draft_id: draft });
  let problem = error;
  if (error?.code === UNIQUE_VIOLATION) {
    // Only the first action counts. The draft is the last one they copied, since that is the one they will use.
    problem = draft ? (await supabase.from("alert_follow_ups").update({ draft_id: draft }).eq("alert_id", id)).error : null;
  }
  if (problem) console.error(JSON.stringify({ event: "note_action_failed", alertId: id, action, error: problem.message }));
}
