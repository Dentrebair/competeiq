import { modelFor } from "@/lib/gemini";
import { modelCostUsd } from "@/lib/model-cost";
import { describe, expect, it } from "vitest";

import { ANALYSIS_CALL, ANALYSIS_SCHEMA, ANALYSIS_SYSTEM_PROMPT, alertContext, parseAnalysis } from "@/lib/analysis";
import type { Alert } from "@/lib/types/database";

const good = {
  deeper_impact: "It lands on your entry price.",
  alternatives: [
    { approach: "Hold", action: "Keep $98", tradeoff: "Lose some volume" },
    { approach: "Bundle", action: "Add a keyring", tradeoff: "Costs $5 a unit" },
  ],
};

describe("parseAnalysis", () => {
  it("returns a well-formed analysis", () => {
    expect(parseAnalysis(JSON.stringify(good))).toEqual(good);
  });

  it("drops fields the model added that nothing asked for", () => {
    const withExtra = { ...good, confidence: 0.9, alternatives: [{ ...good.alternatives[0], note: "x" }] };
    expect(parseAnalysis(JSON.stringify(withExtra))).toEqual({
      deeper_impact: good.deeper_impact,
      alternatives: [good.alternatives[0]],
    });
  });

  it("keeps only the first two alternatives if the model gives more", () => {
    const alt = (approach: string) => ({ approach, action: "do it", tradeoff: "costs something" });
    const parsed = parseAnalysis(JSON.stringify({ deeper_impact: "x", alternatives: [alt("A"), alt("B"), alt("C"), alt("D")] }));
    expect(parsed?.alternatives.map((a) => a.approach)).toEqual(["A", "B"]);
  });

  it("asks the model for exactly two", () => {
    expect(ANALYSIS_SCHEMA.properties.alternatives).toMatchObject({ minItems: 2, maxItems: 2 });
    expect(ANALYSIS_SYSTEM_PROMPT).toContain("exactly two alternatives");
  });

  it.each([
    ["not JSON", "here is some prose"],
    ["a cut-off document", '{"deeper_impact":"It lands'],
    ["JSON that is not an object", "[1,2]"],
    ["an empty impact", JSON.stringify({ ...good, deeper_impact: "   " })],
    ["a missing impact", JSON.stringify({ alternatives: good.alternatives })],
    ["no alternatives", JSON.stringify({ ...good, alternatives: [] })],
    ["alternatives that are not a list", JSON.stringify({ ...good, alternatives: "Hold" })],
    ["an alternative with no tradeoff", JSON.stringify({ ...good, alternatives: [{ approach: "Hold", action: "x" }] })],
    ["a non-object alternative", JSON.stringify({ ...good, alternatives: ["Hold"] })],
  ])("refuses %s", (_label, text) => {
    expect(parseAnalysis(text)).toBeNull();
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
