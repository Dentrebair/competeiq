import { CHANNEL_LABEL } from "@/lib/merchant-profile";
import type { ChannelDraft } from "@/lib/types/database";

/**
 * What the owner did with earlier drafts, for the next one to learn from.
 *
 * Only answers given on drafts count. Feedback on an alert's own recommendation never
 * changes what a model is told (supabase/28), and that stays true.
 */
export type PastDraft = Pick<ChannelDraft, "event" | "channel" | "draft" | "feedback" | "feedback_at">;

const MAX_EXAMPLES = 5;

/** The most useful few: same channel first, then the same kind of move, then the newest. */
export function pickExamples(past: PastDraft[], now: { event: string | null; channel: string }): PastDraft[] {
  const score = (row: PastDraft) =>
    (row.channel === now.channel ? 2 : 0) + (row.event && row.event === now.event ? 1 : 0);
  return past
    .filter((row) => row.feedback && row.feedback in VERDICT)
    .sort((a, b) => score(b) - score(a) || (b.feedback_at ?? "").localeCompare(a.feedback_at ?? ""))
    .slice(0, MAX_EXAMPLES);
}

/** "No time yet" is left out: it says nothing about whether the draft was any good. */
const VERDICT = {
  drove_results: "They used this and it got results",
  implemented: "They used this",
  not_relevant: "They said this was not relevant, so do not repeat it",
} as const;

export function pastDraftLines(examples: PastDraft[]): string {
  if (examples.length === 0) return "";
  const lines = examples.map(
    ({ feedback, channel, draft }) => `- ${VERDICT[feedback as keyof typeof VERDICT]} (${CHANNEL_LABEL[channel]}): ${draft.recommended_move}`,
  );
  return `<past_drafts>\nWhat they did with earlier drafts. Learn their taste from these. Do not reuse figures from them.\n${lines.join("\n")}\n</past_drafts>`;
}
