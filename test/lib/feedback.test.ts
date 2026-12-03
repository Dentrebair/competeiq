import { describe, expect, it } from "vitest";

import { answerLines } from "@/lib/pipeline/digest-request";
import { REPEAT_THRESHOLD, isChoice, isOutcome, isReason, isVerdict, reasonSignals, suggestQuestions } from "@/lib/feedback";

const notUseful = (reason: string | null) => ({ verdict: "not_useful" as const, reason: reason as never });

describe("validation", () => {
  it("accepts only known verdicts and reasons", () => {
    expect(isVerdict("acted_on")).toBe(true);
    expect(isVerdict("great")).toBe(false);
    expect(isReason("wrong_priority")).toBe(true);
    expect(isReason("because")).toBe(false);
  });
});

describe("suggestQuestions", () => {
  it("asks nothing for a single piece of feedback", () => {
    expect(suggestQuestions([notUseful("missing_constraint")], {})).toEqual([]);
    expect(REPEAT_THRESHOLD).toBe(2);
  });

  it("asks the margin and stock questions once a missing constraint repeats", () => {
    const out = suggestQuestions([notUseful("missing_constraint"), notUseful("missing_constraint")], {});
    expect(out.map((s) => s.field)).toEqual(["margin_limits", "stock_constraints"]);
    expect(out[0]).toMatchObject({ because: "missing_constraint", count: 2 });
  });

  it("does not ask what is already answered", () => {
    const out = suggestQuestions([notUseful("missing_constraint"), notUseful("missing_constraint")], { margin_limits: "35% floor" });
    expect(out.map((s) => s.field)).toEqual(["stock_constraints"]);
  });

  it("asks about priority again when it keeps being called wrong, even if one is on file", () => {
    const out = suggestQuestions([notUseful("wrong_priority"), notUseful("wrong_priority")], { priorities: "Grow" });
    expect(out.map((s) => s.field)).toEqual(["priorities"]);
  });

  it("asks about the target customer when recommendations are not relevant", () => {
    const out = suggestQuestions([notUseful("not_relevant"), notUseful("not_relevant")], {});
    expect(out.map((s) => s.field)).toEqual(["target_customer"]);
  });

  it("raises no question for not enough evidence, which context cannot fix", () => {
    expect(suggestQuestions([notUseful("not_enough_evidence"), notUseful("not_enough_evidence")], {})).toEqual([]);
  });

  it("ignores reasons spread too thin, missing reasons, and verdicts other than not useful", () => {
    const out = suggestQuestions(
      [
        notUseful("missing_constraint"),
        notUseful("not_relevant"),
        notUseful(null),
        { verdict: "useful", reason: "missing_constraint" },
        { verdict: "acted_on", reason: "missing_constraint" },
      ],
      {},
    );
    expect(out).toEqual([]);
  });
});

describe("answerLines", () => {
  it("labels answers as stated and leaves out blanks", () => {
    expect(answerLines({ margin_limits: "35% floor", stock_constraints: null, target_customer: "Home brewers" })).toEqual([
      "Stated margin or discount limits: 35% floor",
      null,
      "Stated target customer: Home brewers",
    ]);
  });
});

describe("reasonSignals", () => {
  const rec = (entries: [number, "useful" | "not_useful", string | null][]) =>
    new Map(entries.map(([id, verdict, reason]) => [id, { verdict, reason: reason as never }]));

  it("counts a reason once per alert, however many places it was given", () => {
    const out = reasonSignals(rec([[1, "not_useful", "missing_constraint"]]), [
      { alert_id: 1, choice: "rejected", reason: "missing_constraint" },
      { alert_id: 1, choice: "rejected", reason: "missing_constraint" },
    ]);
    expect(out).toHaveLength(1);
  });

  it("counts rejections on different alerts separately, so they can repeat", () => {
    const out = reasonSignals(rec([]), [
      { alert_id: 1, choice: "rejected", reason: "missing_constraint" },
      { alert_id: 2, choice: "rejected", reason: "missing_constraint" },
    ]);
    expect(suggestQuestions(out, {}).map((s) => s.field)).toEqual(["margin_limits", "stock_constraints"]);
  });

  it("treats a chosen or skipped option as preference, not as something missing", () => {
    expect(
      reasonSignals(rec([[1, "useful", "missing_constraint"]]), [
        { alert_id: 1, choice: "chosen", reason: "missing_constraint" },
        { alert_id: 2, choice: "skipped", reason: "wrong_priority" },
      ]),
    ).toEqual([]);
  });
});

describe("option validation", () => {
  it("accepts only known choices and outcomes", () => {
    expect(isChoice("chosen")).toBe(true);
    expect(isChoice("loved")).toBe(false);
    expect(isOutcome("did_not_help")).toBe(true);
    expect(isOutcome("worked")).toBe(false);
  });
});
