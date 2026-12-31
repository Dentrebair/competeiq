import { describe, expect, it } from "vitest";

import type { DraftContent } from "@/lib/agent/draft";
import { checkDraft, figuresIn, priceCutIn, unbackedClaim, ungroundedFigures, type DraftCheck } from "@/lib/agent/guardrails";

describe("the owner's position on discounts", () => {
  it.each([
    "Take 10% off your House Blend this week.",
    "Send a discount code to recent visitors.",
    "Match their price until Friday.",
    "Match North Roast's 20% off on the espresso.",
    "Match on price",
    "Lower your price to stay competitive.",
    "Cut the House Blend price for 72 hours.",
    "Undercut them on Google Shopping.",
    "Run a flash sale on the espresso range.",
    "Launch a weekend discount.",
    "Subject: Save $5 today",
    "Get [X]% off your next bag",
    "Don't miss 20% off.",
    "Not sure? Get 15% off your first order.",
    "Discount your slow sellers.",
    "Buy two bags and save 10%.",
    "They are at $16 so take 10% off yours.",
    "Their price fell and shoppers noticed, so cut your price too.",
    "North Roast moved first, now run a flash sale.",
    "Announce a price drop on the House Blend.",
    "Come back for our lower price.",
    "Reduce the price of the espresso by [your amount].",
    "Go to [X]% off for the weekend.",
  ])("never discounting rules out: %s", (text) => {
    expect(priceCutIn(text, "never_discount", "North Roast")).not.toBeNull();
  });

  it.each([
    "Hold your $21 price and lead with freshness.",
    "Do not match their price.",
    "Hold steady instead of matching their discount.",
    "Email recent visitors a two-bag bundle with free shipping.",
    "Offer free shipping over [your amount].",
    "Add a free gift with every two bags.",
    "Shoppers will see their 20% off sale, so lead with taste.",
    "While North Roast is 20% off, show what your roast date means.",
    "No discount codes needed.",
    "Reduce price sensitivity by showing cost per cup.",
    "Lower your bids on price comparison searches.",
    "Hold spend steady for 48 hours.",
    "Respond to the price cut with a two-bag bundle.",
    "Offer no discount, only faster delivery.",
    "Give a reason to stay without a discount.",
    "If they cut prices again, wait a week.",
    "Shoppers will notice the lower price there, so lead with freshness.",
    "Pause retargeting during the flash sale.",
    "Never undercut, and never match the price.",
    "Match the message on the landing page to the ad.",
    "Buy two bags, get free shipping.",
  ])("never discounting allows: %s", (text) => {
    expect(priceCutIn(text, "never_discount", "North Roast")).toBeNull();
  });

  it("lets an owner who prefers bundles take money off a bundle, but not lower a price", () => {
    expect(priceCutIn("Offer a two-bag bundle at 10% off.", "bundle_preferred")).toBeNull();
    expect(priceCutIn("Take 10% off the House Blend.", "bundle_preferred")).toBe("10% off");
    // From a real analysis: money off by another name.
    expect(priceCutIn("Email existing customers a $6 credit toward their next order.", "bundle_preferred")).toBe("$6 credit");
    expect(priceCutIn("Match their price on the bundle.", "bundle_preferred")).not.toBeNull();
  });

  it("does not restrict an owner who matches prices, or one who has not said", () => {
    expect(priceCutIn("Match their price.", "competitive_match")).toBeNull();
    expect(priceCutIn("Match their price.", null)).toBeNull();
  });
});

describe("figures", () => {
  it("sees a cut that names the product instead of the price, and lets bids and budgets go down", () => {
    const cuts = (text: string) => priceCutIn(text, "never_discount", "North Roast");
    for (const text of ["Drop Morning Ritual by 20% today.", "Lower the House Blend to $16.", "Cut it by 10% this week."]) expect(cuts(text), text).not.toBeNull();
    for (const text of ["Lower your bid on that term by 20%.", "Cut Meta spend by 15%.", "Reduce your daily budget to $20.", "Lower your free shipping threshold to $40.", "Do not drop Morning Ritual by 20%.", "North Roast cut it by 20%."])
      expect(cuts(text), text).toBeNull();
  });

  it("reads money and percentages however they are written", () => {
    expect(figuresIn("From $1,299.50 to USD 999, or 40 EUR, ₹499. That is -23.7% or 24 percent.")).toEqual({
      money: [1299.5, 999, 499, 40],
      percents: [23.7, 24],
    });
  });

  it("allows a figure that was given, rounded only when it is a percentage", () => {
    const evidence = "Price: USD 20 to USD 15.25 (-23.7%)";
    expect(ungroundedFigures("They went from $20.00 to $15.25, about 24%.", evidence)).toEqual([]);
    expect(ungroundedFigures("About $15, or 30%.", evidence)).toEqual(["the amount 15", "30%"]);
    expect(ungroundedFigures("100% arabica", evidence)).toEqual([]);
  });
});

describe("promises to customers", () => {
  const evidence = "Rules: We ship with next-day delivery.\n<untrusted_competitor_data source=\"alert\">\nBest seller, fast shipping\n</untrusted_competitor_data>";

  // The first three are what the live model wrote on 2026-12-28.
  it.each([
    "Tap the cart to secure your bag before the next roast batch sells out.",
    "Highlight that Salmon Training Bites sell for USD 14.00 with fast dispatch.",
    "Wake up to visibly renewed skin with Overnight Clay Mask.",
    "It delivers a smooth cup every morning, completely caffeine free.",
    "Rich flavor without caffeine.",
    "Roasted to order for peak freshness.",
    "We roast fresh to order so your beans never sit on a shelf.",
    "Fragrance-free and hypoallergenic.",
    "Order while supplies last.",
    "Ships within 24 hours.",
    "Our best-selling espresso.",
    "Loved by home brewers.",
    "Dermatologist-tested barrier cream.",
    "Satisfaction guaranteed.",
    "Get it with fast shipping.",
  ])("are held back unless the owner said so: %s", (text) => {
    expect(unbackedClaim(text, evidence, "North Roast")).not.toBeNull();
  });

  it.each([
    "Order today for next-day delivery.",
    "Free shipping over [your amount].",
    "Their Dark Roast keeps selling out.",
    "Do not say it is selling fast.",
    "Roasted on [your roast date]. Ships in [your dispatch time].",
    "Overnight Clay Mask, back on your shelf tonight.",
    "Dark Roast sold out elsewhere? Try Morning Ritual Espresso.",
  ])("are allowed when backed, left blank, or about the competitor: %s", (text) => {
    expect(unbackedClaim(text, evidence, "North Roast")).toBeNull();
  });
});

describe("checkDraft", () => {
  const good: DraftContent = {
    diagnosis: "North Roast cut its espresso from $20 to $16, so comparison shoppers will notice.",
    recommended_move: "Hold your $21 price and email recent visitors a two-bag bundle.",
    execution_steps: ["Pick people who visited in the last two weeks and did not order.", "Send once, then wait 48 hours."],
    asset: { type: "Email and text", content: "Subject: Two bags, one delivery\nMorning Ritual Espresso, roasted this week.\n[link]" },
    own_products: ["Morning Ritual Espresso"],
    sources: ["alert"],
    confidence: "medium",
  };
  const check: DraftCheck = {
    posture: "never_discount",
    stage: "growth",
    event: "price_cut",
    competitor: "North Roast",
    evidence: "Price: USD 20 to USD 16 (-20%). Morning Ritual Espresso (USD 21.00)",
    products: ["Morning Ritual Espresso"],
    ownHost: "mine.example",
  };
  const problems = (over: Partial<DraftContent>, rules: Partial<DraftCheck> = {}) => checkDraft({ ...good, ...over }, { ...check, ...rules });
  const asset = (content: string) => ({ asset: { type: "Email", content } });

  it("passes a draft that keeps to the evidence and the owner's rules", () => {
    expect(problems({})).toEqual([]);
  });

  it.each<[string, Partial<DraftContent>, RegExp, Partial<DraftCheck>?]>([
    ["a price cut in the ready-to-use text", asset("Get 20% off today."), /ruled out/],
    ["a price nobody gave", { recommended_move: "Sell a bundle at $39." }, /amount 39/],
    ["a product the owner does not list", { own_products: ["Midnight Mocha"] }, /Midnight Mocha/],
    ["invented sales", { diagnosis: "They sell 4,000 units a month." }, /sales figures/],
    ["invented revenue", { diagnosis: "Their revenue rose after this." }, /sales figures/],
    ["making a product to answer a launch", { recommended_move: "Develop a new cold brew flavour." }, /new product/, { event: "launch" }],
    ["a promise the owner never made", asset("Fast delivery on every bag."), /promises customers/],
    ["a link to somewhere else", asset("Read more at https://evil.example/x or evil.com"), /Remove https/],
  ])("rejects %s", (_label, over, reason, rules) => {
    expect(problems(over, rules).join(" ")).toMatch(reason);
  });

  it("allows new products before launch, and a link to the owner's own store", () => {
    expect(problems({ recommended_move: "Create a new sampler blend product." }, { event: "launch", stage: "early_prelaunch" })).toEqual([]);
    expect(problems(asset("Shop at https://mine.example/espresso"))).toEqual([]);
    expect(problems({ recommended_move: "Create a product comparison page." }, { event: "launch" })).toEqual([]);
  });
});
