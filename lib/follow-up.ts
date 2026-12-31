import type { FeedbackReason, FeedbackVerdict } from "@/lib/types/database";

/**
 * Asking an owner how an alert went, once they have done something with it.
 *
 * Shared by the app, the page an email link opens and the worker. Client-safe.
 */

/** Something an owner chose to do. Merely opening an email is never one: mail apps fake that. */
export const ALERT_ACTIONS = ["copy_draft", "open_channel", "rival_link", "ad_link", "open_calculator"] as const;
export type AlertAction = (typeof ALERT_ACTIONS)[number];
export const isAlertAction = (value: unknown): value is AlertAction => (ALERT_ACTIONS as readonly unknown[]).includes(value);

/** "how" is asked a day later, "result" a week after they say they acted. */
export type FollowUpQuestion = "how" | "result";
export type FollowUpAnswer = "acted_on" | "no_time" | "not_relevant" | "drove_results" | "no_results";

export const FOLLOW_UP: Record<FollowUpQuestion, { question: string; answers: FollowUpAnswer[] }> = {
  how: { question: "Did you act on this?", answers: ["acted_on", "no_time", "not_relevant"] },
  result: { question: "Did it work?", answers: ["drove_results", "no_results"] },
};

export const ANSWER_LABEL: Record<FollowUpAnswer, string> = {
  acted_on: "I did it",
  no_time: "No time yet",
  not_relevant: "Not relevant to my store",
  drove_results: "It got results",
  no_results: "No clear result",
};

export const isAnswerTo = (question: FollowUpQuestion, value: unknown): value is FollowUpAnswer =>
  (FOLLOW_UP[question].answers as unknown[]).includes(value);

/** How an answer is stored: "not relevant" is a verdict on the advice with its reason. */
export const answerAsFeedback = (answer: FollowUpAnswer): { verdict: FeedbackVerdict; reason: FeedbackReason | null } =>
  answer === "not_relevant" ? { verdict: "not_useful", reason: "not_relevant" } : { verdict: answer, reason: null };

const HOUR_MS = 3_600_000;

/** How long after they used an alert the app itself asks. Longer than the email does: this costs them nothing. */
const ASK_IN_APP = { afterHours: 24, untilHours: 7 * 24 };
export const RESULT_AFTER_DAYS = 7;
export const RESULT_UNTIL_DAYS = 21;

type Used = { alert_id: number; first_action_at: string };
type Answered = { alert_id: number; verdict: FeedbackVerdict; updated_at: string };

/** "Useful" is an opinion, not an answer to whether they used it. */
const says = (verdict: FeedbackVerdict | undefined) => verdict !== undefined && verdict !== "useful";

/** The alerts to ask about now, and which question. */
export function questionsDue(used: Used[], answered: Answered[], now: number): { alertId: number; ask: FollowUpQuestion }[] {
  const given = new Map(answered.map((row) => [row.alert_id, row]));
  const age = (iso: string) => (now - Date.parse(iso)) / HOUR_MS;
  const how = used
    .filter((row) => !says(given.get(row.alert_id)?.verdict))
    .filter((row) => age(row.first_action_at) >= ASK_IN_APP.afterHours && age(row.first_action_at) < ASK_IN_APP.untilHours)
    .map((row) => ({ alertId: row.alert_id, ask: "how" as const }));
  const result = answered
    .filter((row) => row.verdict === "acted_on")
    .filter((row) => age(row.updated_at) >= RESULT_AFTER_DAYS * 24 && age(row.updated_at) < RESULT_UNTIL_DAYS * 24)
    .map((row) => ({ alertId: row.alert_id, ask: "result" as const }));
  return [...result, ...how];
}
