import "server-only";

import { DECISION_PROFILE_COLUMNS, type DecisionProfile } from "@/lib/decision-context";
import { FEEDBACK_LIMIT } from "@/lib/feedback";
import type { createClient } from "@/lib/supabase/server";
import type { AlertAnalysis, ChannelDraft, OptionFeedback, RecommendationFeedback } from "@/lib/types/database";

/** Everything already saved about a list of changes: what was written, and what the owner answered. */
export interface Readings {
  analyses: AlertAnalysis[];
  drafts: ChannelDraft[];
  feedback: RecommendationFeedback[];
  optionFeedback: OptionFeedback[];
  profile: DecisionProfile | null;
}

/** More than anybody has asked for. The newest are kept. */
const WRITTEN_LIMIT = 1000;

/**
 * Options and drafts that were already written are read here, so they open again for free.
 * They are read whole rather than for a list of alerts, so a page can ask for them together
 * with its alerts instead of after them.
 */
export async function readReadings(supabase: Awaited<ReturnType<typeof createClient>>): Promise<Readings> {
  const [analyses, drafts, feedback, optionFeedback, profile] = await Promise.all([
    supabase.from("alert_analyses").select("*").order("created_at", { ascending: false }).limit(WRITTEN_LIMIT),
    supabase.from("channel_drafts").select("*").not("alert_id", "is", null).order("created_at", { ascending: false }).limit(WRITTEN_LIMIT),
    supabase.from("recommendation_feedback").select("*").limit(FEEDBACK_LIMIT),
    supabase.from("option_feedback").select("*").limit(FEEDBACK_LIMIT),
    supabase.from("brand_profile").select(DECISION_PROFILE_COLUMNS).maybeSingle(),
  ]);
  return {
    analyses: (analyses.data ?? []) as AlertAnalysis[],
    drafts: (drafts.data ?? []) as ChannelDraft[],
    feedback: (feedback.data ?? []) as RecommendationFeedback[],
    optionFeedback: (optionFeedback.data ?? []) as OptionFeedback[],
    profile: (profile.data as DecisionProfile | null) ?? null,
  };
}
