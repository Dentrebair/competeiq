import { modelFor } from "@/lib/gemini";
import { modelCostUsd } from "@/lib/model-cost";
import { describe, expect, it } from "vitest";

import { ANALYSIS_CALL, ANALYSIS_SCHEMA, ANALYSIS_SYSTEM_PROMPT, alertContext, allowedAnalysis, parseAnalysis } from "@/lib/analysis";
import type { Alert } from "@/lib/types/database";

const alternatives = [
  { approach: "Hold", action: "Keep $98", tradeoff: "Lose some volume" },
  { approach: "Bundle", action: "Add a keyring", tradeoff: "Costs $5 a unit" },
];
const parse = (part: "meaning" | "options", value: unknown) => parseAnalysis(part, typeof value === "string" ? value : JSON.stringify(value));

describe("parseAnalysis", () => {
  it("keeps only the part that was asked for", () => {
    expect(parse("meaning", { points: ["It lands on your entry price.", " Yours  is dearer now. "], alternatives })).toEqual({
      deeper_impact: "It lands on your entry price.\nYours is dearer now.",
    });
    expect(parse("options", { points: ["x"], alternatives: [{ ...alternatives[0], note: "x" }, alternatives[1]] })).toEqual({ alternatives });
  });

  it("stops at three points and two options, however many come back", () => {
    expect(parse("meaning", { points: ["a", "b", "c", "d"] })).toEqual({ deeper_impact: "a\nb\nc" });
    expect(parse("options", { alternatives: [...alternatives, ...alternatives] })).toEqual({ alternatives });
  });

  it("asks for one part at a time", () => {
    expect(ANALYSIS_SCHEMA.meaning).toMatchObject({ required: ["points"] });
    expect(ANALYSIS_SCHEMA.options).toMatchObject({ required: ["alternatives"], properties: { alternatives: { minItems: 2, maxItems: 2 } } });
    expect(ANALYSIS_SYSTEM_PROMPT.options).toContain("exactly two alternatives");
    expect(ANALYSIS_SYSTEM_PROMPT.meaning).toContain("give no advice");
  });

  it.each([
    ["meaning", "not JSON", "here is some prose"],
    ["meaning", "a cut-off document", '{"points":["It lands'],
    ["meaning", "JSON that is not an object", "null"],
    ["meaning", "no points", { points: [] }],
    ["meaning", "an empty point", { points: ["a", "   "] }],
    ["meaning", "the other part's answer", { alternatives }],
    ["options", "no alternatives", { alternatives: [] }],
    ["options", "alternatives that are not a list", { alternatives: "Hold" }],
    ["options", "an alternative with no tradeoff", { alternatives: [{ approach: "Hold", action: "x" }] }],
    ["options", "a non-object alternative", { alternatives: ["Hold"] }],
    ["options", "the other part's answer", { points: ["a"] }],
  ] as const)("refuses, for %s, %s", (part, _label, value) => {
    expect(parse(part, value)).toBeNull();
  });
});

describe("allowedAnalysis", () => {
  const about = { competitor_name: "Rival", facts: { ads: { status: "unavailable" } } } as unknown as Alert;
  const match = { approach: "Match", action: "Cut your price to $15.", tradeoff: "Margin" };

  it("leaves out a price cut the owner has ruled out, and says nothing rather than only that", () => {
    expect(allowedAnalysis({ alternatives: [match, alternatives[1]] }, "never_discount", about)).toEqual({ alternatives: [alternatives[1]] });
    expect(allowedAnalysis({ alternatives: [match] }, "never_discount", about)).toBeNull();
    expect(allowedAnalysis({ alternatives: [match] }, "competitive_match", about)).toEqual({ alternatives: [match] });
  });

  it("leaves out a claim about ads nobody could check", () => {
    const points = ["Yours is dearer now.", "They are running Meta ads for it."].join("\n");
    expect(allowedAnalysis({ deeper_impact: points }, null, about)).toEqual({ deeper_impact: "Yours is dearer now." });
    expect(allowedAnalysis({ deeper_impact: "They are running Meta ads for it." }, null, about)).toBeNull();
  });
});

describe("the call", () => {
  it("keeps thinking low and caps what one click can cost", () => {
    expect(ANALYSIS_CALL).toMatchObject({ tier: "reasoning", thinking: "low" });
    expect(modelCostUsd(modelFor("reasoning"), { output_tokens: ANALYSIS_CALL.maxOutputTokens } as never)).toBeLessThanOrEqual(0.2);
    expect(ANALYSIS_CALL.maxOutputTokens).toBeGreaterThanOrEqual(6000);
  });
});

describe("alertContext", () => {
  const alert = {
    competitor_name: "Deathwish Coffee",
    signal_type: "promo_discount",
    severity: "high",
    created_at: "2026-10-16T00:00:00Z",
    summary: "50% off Mystery Shirt",
    impact: null,
    recommended_action: null,
    product_title: "Mystery Shirt",
    previous_price: 30,
    current_price: 15,
    currency: "USD",
    delta_pct: -50,
    ai_available: true,
  } as unknown as Alert;

  it("gives the measured change, not what AI made of it before", () => {
    const text = alertContext({ ...alert, event: "promotion", summary: "A bold move that pressures everyone." } as Alert);
    expect(text).toContain("What changed: Mystery Shirt is on sale at 50% off, from $30.00 to $15.00.");
    expect(text).not.toContain("bold move");
  });

  it("asks for something other than what an older alert already suggested", () => {
    expect(alertContext({ ...alert, recommended_action: "Hold your price." } as Alert)).toContain("Already suggested to the owner: Hold your price.");
    expect(alertContext(alert)).not.toContain("Already suggested");
  });

  it("renders only what the model should reason from", () => {
    const text = alertContext(alert);
    expect(text).toContain("Competitor: Deathwish Coffee");
    expect(text).toContain("Price: USD 30 → USD 15 (-50.0%)");
    expect(text).not.toContain("NOTE:");
  });

  it("says plainly when the alert was never classified", () => {
    expect(alertContext({ ...alert, ai_available: false })).toContain("severity above is a placeholder");
  });
});
