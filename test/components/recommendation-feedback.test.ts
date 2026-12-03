import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/feedback", () => ({ submitFeedback: vi.fn(), saveContextAnswer: vi.fn() }));

import { ContextQuestions, RecommendationFeedbackControl } from "@/components/alerts/recommendation-feedback";

const html = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node);
const noop = () => {};

describe("RecommendationFeedbackControl", () => {
  it("offers the three verdicts and no reasons until one is not useful", () => {
    const out = html(createElement(RecommendationFeedbackControl, { alertId: 1, current: undefined, onChange: noop }));
    expect(out).toContain("Useful");
    expect(out).toContain("Not useful");
    expect(out).toContain("I acted on it");
    expect(out).not.toContain("Wrong priority");
  });

  it("offers optional reasons after a not useful verdict, with the saved one pressed", () => {
    const out = html(
      createElement(RecommendationFeedbackControl, { alertId: 1, current: { verdict: "not_useful", reason: "missing_constraint" }, onChange: noop }),
    );
    expect(out).toContain("Optional");
    for (const label of ["Wrong priority", "Not enough evidence", "Missing business constraint"]) expect(out).toContain(label);
    expect(out).toMatch(/aria-pressed="true"[^>]*>Missing business constraint/);
  });
});

describe("ContextQuestions", () => {
  it("renders nothing when no question is raised", () => {
    expect(html(createElement(ContextQuestions, { suggestions: [], answers: {}, onSaved: noop }))).toBe("");
  });

  it("explains why it asks, that it is optional, and that instructions do not change", () => {
    const out = html(
      createElement(ContextQuestions, {
        suggestions: [{ field: "margin_limits", because: "missing_constraint", count: 3 }],
        answers: {},
        onSaved: noop,
      }),
    );
    expect(out).toContain("margin floor");
    expect(out).toContain("3 recommendations were marked");
    expect(out).toContain("Not now");
    expect(out).toContain("do not change how REAL-LEAD is instructed");
  });
});

import { OptionFeedbackControl } from "@/components/alerts/recommendation-feedback";

describe("OptionFeedbackControl", () => {
  const render = (current: Parameters<typeof OptionFeedbackControl>[0]["current"]) =>
    html(createElement(OptionFeedbackControl, { alertId: 1, approach: "Hold the price", current, onChange: noop }));

  it("offers go with it, skip and doesn't fit, and nothing more until one is picked", () => {
    const out = render(undefined);
    for (const label of ["I&#x27;ll go with this", "Skip", "Doesn&#x27;t fit"]) expect(out).toContain(label);
    expect(out).not.toContain("Optional");
  });

  it("asks an optional reason for a rejection", () => {
    const out = render({ choice: "rejected", reason: null, outcome: null });
    expect(out).toContain("Optional");
    expect(out).toContain("Missing business constraint");
  });

  it("asks whether a chosen option helped, without claiming choosing means it worked", () => {
    const out = render({ choice: "chosen", reason: null, outcome: null });
    expect(out).toContain("did it help?");
    expect(out).toContain("does not mean it worked");
    for (const label of ["It helped", "Too early to tell"]) expect(out).toContain(label);
  });

  it("shows no outcome question for a skipped option", () => {
    expect(render({ choice: "skipped", reason: null, outcome: null })).not.toContain("did it help");
  });
});
