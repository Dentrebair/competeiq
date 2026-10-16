import { describe, expect, it } from "vitest";

import { MIN_MATCH_PCT, matchScore, type CandidateProfile } from "@/lib/competitor-match";

const profile = { categories: ["Wallets", "Cardholders", "Everyday carry"], price_min: 40, price_max: 140, currency: "USD" };

const similar: CandidateProfile = {
  categories: ["wallet", "carry", "accessories"],
  titles: ["Slim Cardholder", "Titanium Wallet"],
  priceMin: 35,
  priceMax: 150,
  currency: "USD",
};

describe("matchScore", () => {
  it("scores a close competitor high and explains every part", () => {
    const result = matchScore(profile, similar, "strong");
    expect(result.score).toBeGreaterThanOrEqual(85);
    expect(result.parts.map((p) => p.key)).toEqual(["categories", "price", "currency", "fit"]);
    expect(result.limitedData).toBe(false);
  });

  it("scores an unrelated store below the display threshold", () => {
    const unrelated: CandidateProfile = {
      categories: ["coffee", "tea"],
      titles: ["Dark Roast"],
      priceMin: 8,
      priceMax: 30,
      currency: "USD",
    };
    expect(matchScore(profile, unrelated, "none").score).toBeLessThan(MIN_MATCH_PCT);
  });

  it("ranks the closer store above the weaker one", () => {
    const weaker: CandidateProfile = { ...similar, categories: ["bags"], titles: ["Tote"], priceMin: 100, priceMax: 400 };
    expect(matchScore(profile, similar, "good").score).toBeGreaterThan(matchScore(profile, weaker, "good").score);
  });

  it("leaves out a part it has no data for instead of counting it as zero", () => {
    const noPrices = { ...profile, price_min: null, price_max: null };
    const result = matchScore(noPrices, similar, "strong");
    expect(result.parts.some((p) => p.key === "price")).toBe(false);
    expect(result.score).toBeGreaterThanOrEqual(85);
  });

  it("does not compare prices across currencies, and says the market differs", () => {
    const result = matchScore(profile, { ...similar, currency: "EUR" }, "strong");
    expect(result.parts.some((p) => p.key === "price")).toBe(false);
    expect(result.parts.find((p) => p.key === "currency")?.score).toBe(0);
  });

  it("caps a score that rests on the model's judgement alone", () => {
    const empty = { categories: [], price_min: null, price_max: null, currency: null };
    const bare: CandidateProfile = { categories: [], titles: [], priceMin: null, priceMax: null, currency: null };
    const result = matchScore(empty, bare, "strong");
    expect(result.limitedData).toBe(true);
    expect(result.score).toBe(70);
  });

  it("treats a single-point price as a match when it sits inside their range", () => {
    const point = { ...profile, price_min: 80, price_max: 80 };
    expect(matchScore(point, similar, "good").parts.find((p) => p.key === "price")?.score).toBe(1);
  });
});
