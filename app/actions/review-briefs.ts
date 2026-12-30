"use server";

import { requireUser } from "@/lib/dal";
import { isUuid } from "@/lib/ids";
import { isPipelineLive } from "@/lib/pipeline-mode";
import { enqueue, isQueueConfigured } from "@/lib/queue/intake";
import { createClient } from "@/lib/supabase/server";
import { QUEUE_NOT_CONFIGURED, userError } from "@/lib/user-messages";

export type BriefRequest = { ok: true; notice: string | null } | { ok: false; error: string };

const REFUSED = {
  unknown: "That competitor does not exist.",
  off: "Review briefs aren't switched on for your brand yet.",
  limit: "You've used this month's review briefs. More are available next month.",
} as const;

/**
 * Ask for a brief on one competitor's unhappy reviews. The database decides whether there is
 * one to spare, so two clicks or two tabs cannot pay for two.
 */
export async function requestReviewBrief(competitorId: unknown): Promise<BriefRequest> {
  await requireUser();
  if (!isUuid(competitorId)) return { ok: false, error: REFUSED.unknown };
  if (!isQueueConfigured()) return { ok: false, error: QUEUE_NOT_CONFIGURED };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("request_review_brief", { p_competitor: competitorId });
  const asked = data?.[0];
  if (error || !asked) {
    return { ok: false, error: userError("request_review_brief_failed", error?.message, "Couldn't ask for the brief. Try again.", { competitorId }) };
  }
  if (asked.outcome === "saved") return { ok: true, notice: null };
  if (asked.outcome !== "claimed" || !asked.brief_id) return { ok: false, error: asked.outcome in REFUSED ? REFUSED[asked.outcome as keyof typeof REFUSED] : REFUSED.unknown };

  try {
    await enqueue("build_review_brief", { briefId: asked.brief_id }, { singletonKey: asked.brief_id });
  } catch (caught) {
    return { ok: false, error: userError("enqueue_review_brief_failed", caught, "Couldn't start the brief. Try again in 15 minutes.", { competitorId }) };
  }
  return { ok: true, notice: (await isPipelineLive()) ? null : "Saved. The background worker is paused, so this will start once it is switched on." };
}
