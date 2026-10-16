import { describe, expect, it } from "vitest";

import { ANALYSIS_CALL, alertContext, parseAnalysis, phaseTitle } from "@/lib/analysis";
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

describe("phaseTitle", () => {
  it("reads the bold title a reasoning summary opens with", () => {
    expect(phaseTitle("**Evaluating Potential Moves**\n\nI've quantified the impact of a price match.")).toBe("Evaluating Potential Moves");
    expect(phaseTitle("  **Analyzing the Deal**\n\nText")).toBe("Analyzing the Deal");
  });

  it("returns null for a continuation chunk with no title, so it is not shown as a step", () => {
    expect(phaseTitle("Dropping to $90 cuts profit per unit to $42.")).toBeNull();
    expect(phaseTitle("")).toBeNull();
    expect(phaseTitle("Some text **not at the start** of the chunk")).toBeNull();
    expect(phaseTitle("****")).toBeNull();
  });
});

describe("the call", () => {
  it("leaves room for thinking inside its output budget", () => {
    expect(ANALYSIS_CALL).toMatchObject({ tier: "reasoning", thinking: "high" });
    // The briefing used ~1,100 thinking tokens against ~260 of answer on a small input.
    expect(ANALYSIS_CALL.maxOutputTokens).toBeGreaterThanOrEqual(16000);
    expect(ANALYSIS_CALL.timeoutMs).toBeGreaterThanOrEqual(120_000);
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
