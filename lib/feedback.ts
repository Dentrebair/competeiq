import type { FeedbackReason, FeedbackVerdict, OptionFeedback, RecommendationFeedback } from "@/lib/types/database";

/**
 * Feedback on a recommendation, and the follow-up questions it can raise.
 *
 * Nothing here changes a prompt. Feedback is stored as given. Repeated reasons
 * only surface an optional question for the operator to answer, and the answer
 * becomes a line in their own business profile (data), not a change to the
 * instructions the models receive. Those stay human-reviewed.
 */

/** Most feedback rows a page reads. One operator gives a few per alert, so this is far above real use. */
export const FEEDBACK_LIMIT = 2000;

export const FEEDBACK_VERDICTS: FeedbackVerdict[] = ["useful", "not_useful", "acted_on", "no_time", "drove_results", "no_results"];

export const VERDICT_LABEL: Record<FeedbackVerdict, string> = {
  useful: "Useful",
  not_useful: "Not useful",
  acted_on: "I acted on it",
  no_time: "No time yet",
  drove_results: "It got results",
  no_results: "No clear result",
};

export const FEEDBACK_REASONS: FeedbackReason[] = [
  "wrong_priority",
  "not_enough_evidence",
  "missing_constraint",
  "not_relevant",
  "other",
];

export const REASON_LABEL: Record<FeedbackReason, string> = {
  wrong_priority: "Wrong priority",
  not_enough_evidence: "Not enough evidence",
  missing_constraint: "Missing business constraint",
  not_relevant: "Not relevant to my store",
  other: "Other",
};

export function isVerdict(value: unknown): value is FeedbackVerdict {
  return typeof value === "string" && (FEEDBACK_VERDICTS as string[]).includes(value);
}

export function isReason(value: unknown): value is FeedbackReason {
  return typeof value === "string" && (FEEDBACK_REASONS as string[]).includes(value);
}

/** The profile answers the operator can give. `priorities` already exists; the rest were added with feedback. */
export type ContextField = "priorities" | "margin_limits" | "stock_constraints" | "target_customer";

export const CONTEXT_FIELDS: ContextField[] = ["priorities", "margin_limits", "stock_constraints", "target_customer"];

export const MAX_ANSWER_LENGTH = 500;

export const CONTEXT_QUESTION: Record<ContextField, { prompt: string; placeholder: string }> = {
  priorities: {
    prompt: "What is your main business priority right now?",
    placeholder: "For example: grow repeat customers this quarter, or clear old stock",
  },
  margin_limits: {
    prompt: "Do you have a margin floor or a limit on discounts?",
    placeholder: "For example: never below 35% gross margin, discounts capped at 15%",
  },
  stock_constraints: {
    prompt: "Are there stock constraints that limit what you can do?",
    placeholder: "For example: roasting capacity is fixed, bestsellers sell out in a week",
  },
  target_customer: {
    prompt: "Who is your target customer?",
    placeholder: "For example: home brewers who buy whole bean on subscription",
  },
};

/** Which questions each reason points to. Not enough evidence is a gap in the data, not in what the operator knows. */
const REASON_QUESTIONS: Record<FeedbackReason, ContextField[]> = {
  wrong_priority: ["priorities"],
  missing_constraint: ["margin_limits", "stock_constraints"],
  not_relevant: ["target_customer"],
  not_enough_evidence: [],
  other: [],
};

/** A reason must come up this many times before a question is raised. */
export const REPEAT_THRESHOLD = 2;

export type ContextAnswers = Partial<Record<ContextField, string | null>>;

export type ContextSuggestion = { field: ContextField; because: FeedbackReason; count: number };

/**
 * The questions repeated feedback points to. A reason raises its questions once
 * it has been given on at least REPEAT_THRESHOLD different alerts. A question
 * already answered is not asked again, except the priority one: a priority that
 * is on file but keeps being called wrong is exactly the one that may be stale,
 * so it is asked with the current answer shown.
 *
 * Only a not-useful verdict carries a reason, so only those count.
 */
export function suggestQuestions(feedback: Pick<RecommendationFeedback, "verdict" | "reason">[], answers: ContextAnswers): ContextSuggestion[] {
  const counts = new Map<FeedbackReason, number>();
  for (const row of feedback) {
    if (row.verdict !== "not_useful" || !row.reason) continue;
    counts.set(row.reason, (counts.get(row.reason) ?? 0) + 1);
  }

  const out: ContextSuggestion[] = [];
  const seen = new Set<ContextField>();
  for (const [reason, count] of [...counts.entries()].sort((a, b) => b[1] - a[1])) {
    if (count < REPEAT_THRESHOLD) continue;
    for (const field of REASON_QUESTIONS[reason]) {
      if (seen.has(field)) continue;
      if (field !== "priorities" && answers[field]?.trim()) continue;
      seen.add(field);
      out.push({ field, because: reason, count });
    }
  }
  return out;
}

// --- Feedback on suggested options ------------------------------------------

export type OptionChoice = "chosen" | "skipped" | "rejected";
export type OptionOutcome = "helped" | "did_not_help" | "too_early";

export const OPTION_CHOICES: OptionChoice[] = ["chosen", "skipped", "rejected"];
export const OPTION_OUTCOMES: OptionOutcome[] = ["helped", "did_not_help", "too_early"];

export const CHOICE_LABEL: Record<OptionChoice, string> = {
  chosen: "I'll go with this",
  skipped: "Skip",
  rejected: "Doesn't fit",
};

export const OUTCOME_LABEL: Record<OptionOutcome, string> = {
  helped: "It helped",
  did_not_help: "It didn't help",
  too_early: "Too early to tell",
};

export function isChoice(value: unknown): value is OptionChoice {
  return typeof value === "string" && (OPTION_CHOICES as string[]).includes(value);
}

export function isOutcome(value: unknown): value is OptionOutcome {
  return typeof value === "string" && (OPTION_OUTCOMES as string[]).includes(value);
}

/** Option feedback is looked up by alert and option title. */
export const optionKey = (alertId: number, approach: string) => `${alertId}::${approach}`;

/**
 * Every reason the operator gave on an alert, once per alert and reason, as
 * not-useful signals for `suggestQuestions`. Counting per alert matters: an
 * operator who rejects both options on one alert for the same reason has told us
 * one thing, not two. Only a rejection carries a reason that counts. A chosen or
 * skipped option says what they prefer, not what the system is missing.
 */
export function reasonSignals(
  recommendation: Map<number, Pick<RecommendationFeedback, "verdict" | "reason">>,
  options: Pick<OptionFeedback, "alert_id" | "choice" | "reason">[],
): { verdict: "not_useful"; reason: FeedbackReason }[] {
  const seen = new Set<string>();
  const out: { verdict: "not_useful"; reason: FeedbackReason }[] = [];
  const add = (alertId: number, reason: FeedbackReason | null) => {
    if (!reason) return;
    const key = `${alertId}:${reason}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ verdict: "not_useful", reason });
  };
  for (const [alertId, row] of recommendation) if (row.verdict === "not_useful") add(alertId, row.reason);
  for (const row of options) if (row.choice === "rejected") add(row.alert_id, row.reason);
  return out;
}
