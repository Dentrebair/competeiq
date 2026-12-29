import { describe, expect, it } from "vitest";

import {
  HIGH_IMPACT_SCORE,
  contextItems,
  matchesPriority,
  profileChangedSince,
  type DecisionProfile,
} from "@/lib/decision-context";
import { EMPTY_MERCHANT_PROFILE } from "@/lib/merchant-profile";

const profile = (over: Partial<DecisionProfile> = {}): DecisionProfile => ({
  name: "Acme",
  catalogue_source: "confirmed",
  categories: ["coffee"],
  product_count: 40,
  price_min: 10,
  price_max: 30,
  currency: "USD",
  audience: "Home brewers",
  positioning: "Premium",
  priorities: "Protect margin",
  notes: null,
  margin_limits: null,
  stock_constraints: null,
  target_customer: null,
  updated_at: "2026-10-01T00:00:00Z",
  ...EMPTY_MERCHANT_PROFILE,
  ...over,
});

const bySource = (items: ReturnType<typeof contextItems>) =>
  Object.fromEntries(items.map((item) => [item.label, item.source]));

describe("contextItems", () => {
  it("lists the Store setup answers in words, as stated", () => {
    const items = contextItems(
      profile({
        stage: "growth",
        pricing_posture: "never_discount",
        priority_90d: "protect_margin",
        active_channels: ["seo"],
        hero_products: [{ title: "Dark Roast", handle: null, price: 20, category: null, margin_tier: "high" }],
      }),
    );
    expect(items.slice(0, 5)).toEqual([
      { label: "Stage", value: "Selling, $1M a year or more", source: "stated" },
      { label: "Main goal, next 90 days", value: "Protect our margin", source: "stated" },
      { label: "Discounts", value: "We never discount", source: "stated" },
      { label: "Main products", value: "Dark Roast (USD 20.00, high margin)", source: "stated" },
      { label: "Sales channels", value: "Search engines (SEO)", source: "stated" },
    ]);
  });

  it("is empty without a profile", () => {
    expect(contextItems(null)).toEqual([]);
  });

  it("separates stated, store-read and inferred details", () => {
    expect(bySource(contextItems(profile()))).toEqual({
      Priorities: "stated",
      Categories: "store",
      "Price range": "store",
      Products: "store",
      Audience: "inferred",
      Positioning: "inferred",
    });
  });

  it("treats a catalogue read from copy, or from an unknown source, as inferred", () => {
    expect(bySource(contextItems(profile({ catalogue_source: "inferred" }))).Categories).toBe("inferred");
    expect(bySource(contextItems(profile({ catalogue_source: null }))).Categories).toBe("inferred");
  });

  it("treats a described business as stated throughout", () => {
    const sources = new Set(Object.values(bySource(contextItems(profile({ catalogue_source: "described" })))));
    expect([...sources]).toEqual(["stated"]);
  });

  it("omits details that are not set rather than listing blanks", () => {
    const labels = contextItems(profile({ priorities: null, categories: [], product_count: null, price_min: null })).map(
      (item) => item.label,
    );
    expect(labels).toEqual(["Audience", "Positioning"]);
  });
});

describe("profileChangedSince", () => {
  it("is true only when the profile was saved after the alert", () => {
    expect(profileChangedSince(profile(), { created_at: "2026-09-01T00:00:00Z" })).toBe(true);
    expect(profileChangedSince(profile(), { created_at: "2026-10-02T00:00:00Z" })).toBe(false);
    expect(profileChangedSince(null, { created_at: "2026-09-01T00:00:00Z" })).toBe(false);
  });
});

describe("matchesPriority", () => {
  const alert = (over: object) => ({ ai_available: true, severity: "medium", impact_score: null as number | null, ...over });

  it("all matches everything", () => {
    expect(matchesPriority(alert({ ai_available: false }), "all")).toBe(true);
  });

  it("severity filters on severity, not on the impact score", () => {
    expect(matchesPriority(alert({ severity: "high", impact_score: 5 }), "severity")).toBe(true);
    expect(matchesPriority(alert({ severity: "low", impact_score: 99 }), "severity")).toBe(false);
  });

  it("never treats an unclassified alert as high severity", () => {
    expect(matchesPriority(alert({ severity: "critical", ai_available: false }), "severity")).toBe(false);
  });

  it("impact filters on the score, at the threshold and above", () => {
    expect(matchesPriority(alert({ severity: "low", impact_score: HIGH_IMPACT_SCORE }), "impact")).toBe(true);
    expect(matchesPriority(alert({ severity: "critical", impact_score: HIGH_IMPACT_SCORE - 1 }), "impact")).toBe(false);
  });

  it("never treats a missing score as high or low impact", () => {
    expect(matchesPriority(alert({ impact_score: null }), "impact")).toBe(false);
  });
});
