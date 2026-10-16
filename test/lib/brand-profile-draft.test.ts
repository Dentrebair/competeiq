import { describe, expect, it } from "vitest";

import { checkBrandProfileDraft, cleanBrandName } from "@/lib/brand-profile-draft";

const good = {
  url: "https://shop.example",
  name: "Shop",
  platform: "shopify",
  catalogueSource: "confirmed",
  categories: ["Wallets", "wallets", " Cardholders "],
  productCount: 120,
  priceMin: 40,
  priceMax: 140,
  currency: "usd",
  audience: "Commuters",
  positioning: null,
  note: "Read from the store.",
};

describe("checkBrandProfileDraft", () => {
  it("accepts a good draft and returns a cleaned copy", () => {
    const result = checkBrandProfileDraft(good);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.draft.categories).toEqual(["Wallets", "Cardholders"]);
      expect(result.draft.currency).toBe("USD");
      expect(result.draft.positioning).toBeNull();
    }
  });

  it("accepts a described business with nothing but categories", () => {
    const result = checkBrandProfileDraft({
      ...good, url: null, catalogueSource: "described", productCount: null, priceMin: null, priceMax: null, currency: null,
    });
    expect(result.ok).toBe(true);
  });

  it.each([
    ["not an object", null],
    ["an unknown source", { ...good, catalogueSource: "guessed" }],
    ["too many categories", { ...good, categories: Array.from({ length: 31 }, (_, i) => `c${i}`) }],
    ["an oversized category", { ...good, categories: ["x".repeat(61)] }],
    ["a non-string category", { ...good, categories: [42] }],
    ["an oversized name", { ...good, name: "x".repeat(121) }],
    ["a negative price", { ...good, priceMin: -1 }],
    ["a non-finite price", { ...good, priceMax: Number.POSITIVE_INFINITY }],
    ["a price range the wrong way round", { ...good, priceMin: 200, priceMax: 100 }],
    ["a fractional product count", { ...good, productCount: 1.5 }],
    ["a bad currency", { ...good, currency: "dollars" }],
    ["a missing platform", { ...good, platform: "" }],
    ["a prose field over the limit", { ...good, audience: "x".repeat(1001) }],
  ])("refuses %s", (_label, input) => {
    expect(checkBrandProfileDraft(input).ok).toBe(false);
  });
});

describe("cleanBrandName", () => {
  it("keeps a real name, trimmed", () => {
    expect(cleanBrandName("  Acme Coffee Co. ")).toBe("Acme Coffee Co.");
    expect(cleanBrandName("Unclear Skies Co")).toBe("Unclear Skies Co");
  });

  it("drops the placeholders a model writes when a business gave no name", () => {
    for (const placeholder of ["Unclear from the available data", "unknown", "Not provided", "N/A", "None", "No name given", "", "   ", null, undefined, 42]) {
      expect(cleanBrandName(placeholder), String(placeholder)).toBeNull();
    }
  });
});
