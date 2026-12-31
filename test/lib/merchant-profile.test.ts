import { afterEach, describe, expect, it, vi } from "vitest";

import { checkMerchantProfile, merchantProfileLines, type MerchantProfile } from "@/lib/merchant-profile";
import { buildDigestUserContent } from "@/lib/pipeline/digest-request";
import { ANALYSIS_SCHEMA, ANALYSIS_SYSTEM_PROMPT } from "@/lib/analysis";
import { brandProfileContext } from "@/lib/brand-context";
import { listShopifyProducts } from "@/lib/store-reader";

const product = { title: " Dark  Roast ", handle: "dark-roast", price: 20, category: "Coffee", margin_tier: "high" };
const growth = {
  stage: "growth",
  target_niche: "",
  pricing_posture: "never_discount",
  priority_90d: "protect_margin",
  active_channels: ["meta_ads", "meta_ads"],
  hero_products: [product, { ...product, title: "Same handle" }],
};
const prelaunch = {
  stage: "early_prelaunch",
  target_niche: "Cold brew",
  pricing_posture: "bundle_preferred",
  priority_90d: "validate_offer",
  active_channels: [],
  hero_products: [],
};
const errorFor = (input: unknown) => {
  const result = checkMerchantProfile(input);
  return result.ok ? null : result.error;
};

describe("checkMerchantProfile", () => {
  it("returns a cleaned copy, one entry per product and channel", () => {
    expect(checkMerchantProfile(growth)).toEqual({
      ok: true,
      profile: {
        ...growth,
        target_niche: null,
        active_channels: ["meta_ads"],
        hero_products: [{ ...product, title: "Dark Roast" }],
      },
    });
  });

  it("is happy with a single main product", () => {
    expect(errorFor({ ...growth, hero_products: [product] })).toBeNull();
  });

  it("asks each stage only for what it needs", () => {
    expect(errorFor(prelaunch)).toBeNull();
    expect(errorFor({ ...prelaunch, target_niche: " " })).toBe("Say what you plan to sell.");
    expect(errorFor({ ...growth, stage: "early_live", hero_products: [], active_channels: [] })).toBeNull();
    expect(errorFor({ ...growth, hero_products: [] })).toBe("Choose at least one main product.");
    expect(errorFor({ ...growth, active_channels: [] })).toBe("Choose at least one place you sell or advertise.");
  });

  it("keeps no main products for a business with nothing on sale", () => {
    expect(checkMerchantProfile({ ...prelaunch, hero_products: [product] })).toMatchObject({ profile: { hero_products: [] } });
  });

  it.each([
    ["no stage", { ...growth, stage: null }],
    ["a stage from Object.prototype", { ...growth, stage: "constructor" }],
    ["a goal from another stage", { ...growth, priority_90d: "validate_offer" }],
    ["an unknown channel", { ...growth, active_channels: ["fax"] }],
    ["too many products", { ...growth, hero_products: Array.from({ length: 11 }, (_, i) => ({ ...product, handle: `p${i}` })) }],
    ["a negative price", { ...growth, hero_products: [{ ...product, price: -1 }] }],
    ["a product without a name", { ...growth, hero_products: [{ ...product, title: "  " }] }],
    ["something that is not an answer at all", "growth"],
  ])("refuses %s", (_label, input) => {
    expect(errorFor(input)).toEqual(expect.any(String));
  });
});

describe("what the models are told", () => {
  const checked = checkMerchantProfile({ ...growth, target_niche: "Coffee" });
  const brand = { name: "Mine", currency: "USD", ...(checked as { profile: MerchantProfile }).profile };

  it("adds nothing until the owner has answered", () => {
    expect(merchantProfileLines({})).toEqual([]);
  });

  it("rules out price cuts for an owner who never discounts or prefers bundles, and only then", () => {
    const rule = /Never recommend cutting a price/;
    expect(merchantProfileLines({ pricing_posture: "never_discount" })[0]).toMatch(rule);
    expect(merchantProfileLines({ pricing_posture: "bundle_preferred" })[0]).toMatch(rule);
    expect(merchantProfileLines({ pricing_posture: "competitive_match" })[0]).not.toMatch(rule);
  });

  it("reaches both a reading and the briefing", () => {
    const alert = brandProfileContext({ categories: [], ...brand } as never, []);
    const briefing = buildDigestUserContent({ alerts: [], competitorNames: [], brand, periodStart: new Date(0), periodEnd: new Date(0) });
    for (const line of merchantProfileLines(brand)) {
      expect(alert).toContain(line);
      expect(briefing).toContain(line);
    }
    expect(alert).toContain("Stated main products: Dark Roast (USD 20.00, high margin).");
  });

  it("asks for short points, which are shown as bullets", () => {
    expect(JSON.stringify(ANALYSIS_SCHEMA.meaning)).toContain("14 words at most");
    expect(JSON.stringify(ANALYSIS_SCHEMA.options)).toContain("25 words at most");
    expect(ANALYSIS_SYSTEM_PROMPT.meaning).toContain("give no advice");
  });
});

// The store is made up, so there is no address to look up. test/lib/public-address.test.ts covers that check.
vi.mock("@/lib/public-address", () => ({ isPublicUrl: async () => true }));

describe("listShopifyProducts", () => {
  afterEach(() => vi.unstubAllGlobals());
  const feed = (products: unknown[], type = "application/json; charset=utf-8") =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ products }), { headers: { "content-type": type } })));
  // The shape of a real response (allbirds.com/products.json, 2026-12-28): prices are strings.
  const shoe = { id: 1, title: "Golf Dasher", handle: "golf-dasher", product_type: "Shoes", variants: [{ price: "105.00" }, { price: "98.00" }] };

  it("gives each product its lowest price", async () => {
    feed([shoe, { ...shoe, handle: "free", product_type: "", variants: [{ price: "0.00" }] }]);
    expect(await listShopifyProducts("https://mine.example")).toEqual({
      products: [
        { title: "Golf Dasher", handle: "golf-dasher", price: 98, category: "Shoes" },
        { title: "Golf Dasher", handle: "free", price: null, category: null },
      ],
      mayHaveMore: false,
    });
  });

  it("says there may be more when the page is full", async () => {
    feed(Array.from({ length: 250 }, (_, i) => ({ ...shoe, handle: `p${i}` })));
    expect((await listShopifyProducts("https://mine.example"))?.mayHaveMore).toBe(true);
  });

  it("is null, not empty, when the store refuses or hides its feed", async () => {
    feed([shoe], "text/html");
    expect(await listShopifyProducts("https://mine.example")).toBeNull();
    feed([]);
    expect(await listShopifyProducts("https://mine.example")).toBeNull();
  });
});

describe("the owner's own rules", () => {
  it("reach every AI call, naming the channel when a rule has one", () => {
    expect(
      merchantProfileLines({
        rules: [
          { channel: null, rule_text: "Never name a competitor" },
          { channel: "email_sms_klaviyo", rule_text: "No emojis" },
        ],
      }),
    ).toEqual(["Stated rule, always follow it: Never name a competitor", "Stated rule for Email and SMS, always follow it: No emojis"]);
  });
});
