import { describe, expect, it } from "vitest";

import { answerAsFeedback, isAnswerTo, questionsDue } from "@/lib/follow-up";
import type { FeedbackVerdict } from "@/lib/types/database";

const NOW = Date.parse("2026-12-30T12:00:00Z");
const ago = (hours: number) => new Date(NOW - hours * 3_600_000).toISOString();
const used = (hours: number, alert_id = 1) => ({ alert_id, first_action_at: ago(hours) });
const said = (verdict: FeedbackVerdict, hours: number, alert_id = 1) => ({ alert_id, verdict, updated_at: ago(hours) });

describe("asking how it went, in the app", () => {
  it("waits a day, and stops after a week", () => {
    expect(questionsDue([used(23)], [], NOW)).toEqual([]);
    expect(questionsDue([used(24)], [], NOW)).toEqual([{ alertId: 1, ask: "how" }]);
    expect(questionsDue([used(7 * 24)], [], NOW)).toEqual([]);
  });

  it("does not ask again once answered, but an opinion is not an answer", () => {
    expect(questionsDue([used(30)], [said("no_time", 1)], NOW)).toEqual([]);
    expect(questionsDue([used(30)], [said("useful", 1)], NOW)).toEqual([{ alertId: 1, ask: "how" }]);
  });

  it("asks whether it worked a week after they say they acted, for two weeks", () => {
    expect(questionsDue([], [said("acted_on", 6 * 24)], NOW)).toEqual([]);
    expect(questionsDue([], [said("acted_on", 7 * 24)], NOW)).toEqual([{ alertId: 1, ask: "result" }]);
    expect(questionsDue([], [said("acted_on", 21 * 24)], NOW)).toEqual([]);
    expect(questionsDue([], [said("drove_results", 8 * 24)], NOW)).toEqual([]);
  });
});

describe("an answer", () => {
  it("must belong to its question", () => {
    expect(isAnswerTo("how", "no_time")).toBe(true);
    expect(isAnswerTo("how", "drove_results")).toBe(false);
    expect(isAnswerTo("result", "no_time")).toBe(false);
  });

  it("keeps being too busy apart from being irrelevant", () => {
    expect(answerAsFeedback("no_time")).toEqual({ verdict: "no_time", reason: null });
    expect(answerAsFeedback("not_relevant")).toEqual({ verdict: "not_useful", reason: "not_relevant" });
  });
});
