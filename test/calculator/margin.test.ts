import { describe, expect, it } from "vitest";

import { cutBreaksLimit, matchOrBundle, suggestedBundlePrice, type MarginInput } from "@/lib/calculator/margin";
import { shortAnswer, verdict } from "@/lib/calculator/words";

const FORTY: MarginInput = { price: 40, unitCost: 17, orderCost: 6, minProfit: 12, cutPct: 20, bundleQty: 2, bundlePrice: 67 };
const THIRTY: MarginInput = { price: 30, unitCost: 7, orderCost: 6, extraItemCost: 1, cutPct: 20, bundleQty: 2, bundlePrice: 50 };

describe("matchOrBundle", () => {
  it("CALC-01: matching 20% on a $40 product breaks a $12 limit and needs 89% more orders", () => {
    const { hold, match, afterAds } = matchOrBundle(FORTY);
    expect(hold.profit).toBe(17);
    expect(match).toEqual({ price: 32, profit: 9, status: "below_limit", breakEven: 1.89, extraOrdersPct: 89 });
    expect(afterAds).toBe(false);
  });

  it("CALC-02: a $50 two-pack of a $30 product earns $12 more an order", () => {
    expect(matchOrBundle(THIRTY).bundle).toEqual({ price: 50, unitPrice: 25, profit: 29, profitPerItem: 14.5, vsHold: 12, status: "ok" });
  });

  it("CALC-03: a cut that loses money has no number of orders that would make up for it", () => {
    expect(matchOrBundle({ ...FORTY, cutPct: 60 }).match).toMatchObject({ status: "loses_money", breakEven: null, extraOrdersPct: null });
  });

  it("matches the PRD's $21 coffee example", () => {
    const { hold, match } = matchOrBundle({ price: 21, unitCost: 7, orderCost: 4, cutPct: 20, bundleQty: 2, bundlePrice: 38 });
    expect([hold.profit, match.profit, match.extraOrdersPct]).toEqual([10, 5.8, 72]);
  });

  it("never lets an ad cost break a limit by itself", () => {
    const { match, hold, afterAds } = matchOrBundle({ ...FORTY, cutPct: 0, adCost: 10 });
    expect(hold.profit).toBe(7);
    expect(match.status).toBe("ok");
    expect(afterAds).toBe(true);
  });

  it("adds nothing for a second item unless told to", () => {
    expect(matchOrBundle({ ...THIRTY, extraItemCost: null }).bundle.profit).toBe(30);
  });

  it("does not hold a pack to the lowest price for one", () => {
    expect(matchOrBundle({ ...THIRTY, lowestPrice: 60 }).bundle.status).toBe("ok");
  });
});

describe("cutBreaksLimit", () => {
  const none = { unit_cost: null, order_cost: null, min_profit: null, lowest_price: null };
  it.each([
    ["a lowest price is enough by itself", { ...none, lowest_price: 35 }, 20, true],
    ["a cut that stays above it is fine", { ...none, lowest_price: 30 }, 20, false],
    ["costs show a loss without any limit set", { ...none, unit_cost: 25, order_cost: 9 }, 20, true],
    ["costs and a lowest profit", { ...none, unit_cost: 17, order_cost: 6, min_profit: 12 }, 20, true],
    ["half the costs say nothing", { ...none, unit_cost: 39 }, 20, false],
    ["nothing given", null, 50, false],
  ])("%s", (_name, costs, pct, expected) => {
    expect(cutBreaksLimit(40, costs, pct)).toBe(expected);
  });
  it("needs a price and a real cut", () => {
    expect(cutBreaksLimit(null, { ...none, lowest_price: 35 }, 20)).toBe(false);
    expect(cutBreaksLimit(20, { ...none, lowest_price: 35 }, 0)).toBe(false);
  });
});

describe("the words", () => {
  const say = (input: MarginInput) => verdict(matchOrBundle(input), input.bundleQty, "USD");
  it("says what matching costs, and what the pack earns", () => {
    expect(say(FORTY)).toEqual({
      tone: "stop",
      title: "Matching breaks your limit",
      lines: ["Profit drops from $17.00 to $9.00 an order. You'd need 89% more orders to earn the same.", "A 2-pack at $67.00 earns $10.00 more per order than selling one."],
    });
  });
  it("says so when every order would lose money", () => {
    expect(say({ ...FORTY, cutPct: 60 }).lines[0]).toBe("At $16.00 you lose $7.00 on every order. More orders make it worse.");
    expect(say({ ...FORTY, cutPct: 60 }).title).toBe("Don't match it");
  });
  it("does not blame a cut for a product that already loses money", () => {
    expect(say({ ...FORTY, unitCost: 50 }).title).toBe("You already lose money at full price");
  });
});

it("suggests a pack price about a sixth off, in whole money", () => {
  expect(suggestedBundlePrice(30, 2)).toBe(50);
  expect(suggestedBundlePrice(4, 2)).toBe(6.72);
});

describe("free shipping instead of a cut", () => {
  // $40, costs 17 + 6, and the customer pays 5 for shipping: 22 an order today.
  const mug = { price: 40, unitCost: 17, orderCost: 6, cutPct: 20, bundleQty: 2, bundlePrice: 67 };

  it("changes nothing for a store that did not say what it charges", () => {
    expect(matchOrBundle(mug)).toMatchObject({ hold: { profit: 17 }, match: { profit: 9 }, freeShipping: null });
    const free = matchOrBundle({ ...mug, shippingCharged: 0 });
    expect(free).toMatchObject({ hold: { profit: 17 }, freeShipping: { given: 0, profit: 17 } });
    expect(verdict(free, "free_shipping", "USD").lines.at(-1)).toMatch(/already ship for free/);
  });
  it("counts what customers pay for shipping, and gives away exactly that", () => {
    const result = matchOrBundle({ ...mug, shippingCharged: 5 });
    expect(result).toMatchObject({ hold: { profit: 22 }, match: { profit: 14 }, bundle: { profit: 32 }, freeShipping: { profit: 17, given: 5, status: "ok", extraOrdersPct: 29 } });
    expect(verdict(result, "free_shipping", "USD").lines).toEqual(expect.arrayContaining(["Free shipping costs you $5.00 an order, $3.00 less than matching.", "With free shipping you'd need 29% more orders to earn the same."]));
  });
  it("holds it to the owner's own limit, before ads", () => {
    const result = matchOrBundle({ ...mug, shippingCharged: 5, minProfit: 18, adCost: 3 });
    expect(result.freeShipping).toMatchObject({ profit: 14, status: "below_limit" });
    expect(verdict(result, "free_shipping", "USD").lines.join(" ")).toMatch(/below your limit/);
  });
  it("says what is missing, or that it costs more than they make", () => {
    expect(verdict(matchOrBundle(mug), "free_shipping", "USD").lines.at(-1)).toMatch(/Add what you charge/);
    expect(verdict(matchOrBundle({ ...mug, unitCost: 34, orderCost: 9, shippingCharged: 5 }), "free_shipping", "USD").lines.at(-1)).toMatch(/more than you make/);
  });
  it("counts in the alert's one line and in the owner's limit too", () => {
    const costs = { unit_cost: 17, order_cost: 6, shipping_charged: 5, min_profit: 12, lowest_price: null };
    expect(shortAnswer({ title: "Mug", price: 40, costs }, 20, "USD")).toContain("from $22.00 to $14.00");
    expect(cutBreaksLimit(40, costs, 20)).toBe(false);
    expect(cutBreaksLimit(40, { ...costs, shipping_charged: null }, 20)).toBe(true);
  });
});
