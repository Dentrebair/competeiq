import { describe, expect, it } from "vitest";

import { priceCutIn } from "@/lib/agent/guardrails";
import { ANALYSIS_SYSTEM_PROMPT, alertContext } from "@/lib/analysis";
import { brandProfileContext } from "@/lib/brand-context";
import { amountText, parseAmount } from "@/lib/calculator/amount";
import { calculatorStart, limitNote, postureFor, rivalCut, startFor } from "@/lib/calculator/start";
import { deliveredLine, shortAnswer } from "@/lib/calculator/words";
import { NO_COSTS, checkMerchantProfile, type HeroProduct } from "@/lib/merchant-profile";
import { renderEmail } from "@/lib/notify/email";
import { readLinkToken } from "@/lib/notify/links";
import { alertMessage } from "@/lib/notify/messages";
import { renderSlack } from "@/lib/notify/slack";
import type { Alert, BrandProfile } from "@/lib/types/database";

/** What an owner's products cost them stays with them: not to the AI, not into a message, not into a link. */

const SECRET = "a-test-secret-that-is-long-enough-to-use";
// Figures that appear nowhere else, so finding one anywhere means it leaked.
const COSTS = { ...NO_COSTS, unit_cost: 17.31, order_cost: 6.47, min_profit: 12.83, lowest_price: 35.19, extra_item_cost: 1.93, stock: "extra" as const };
const SECRETS = /17\.31|6\.47|12\.83|35\.19|1\.93/;
const PRODUCT: HeroProduct = { title: "Morning Ritual", handle: "morning", price: 40, category: null, margin_tier: null, costs: COSTS };
const profile = { stage: "growth", name: "Mine", currency: "USD", pricing_posture: "competitive_match", hero_products: [PRODUCT], active_channels: [], categories: [] } as unknown as BrandProfile;
const alert = {
  id: 7, competitor_name: "Peak Roast", event: "promotion", signal_type: "promo_discount", severity: "high", ai_available: true, summary: "On sale.", impact: null, recommended_action: "Offer a bundle.",
  product_title: "House Blend", product_url: null, previous_price: 20, current_price: 16, delta_pct: -20, currency: "usd", matched_product: "morning ritual", move_channel: "store", facts: {}, created_at: "2026-12-31T00:00:00Z",
} as unknown as Alert;

describe("an owner's costs", () => {
  it("never reach the AI, though it is told not to match", () => {
    const sent = [...Object.values(ANALYSIS_SYSTEM_PROMPT), alertContext(alert), brandProfileContext(profile as never, []), limitNote(profile, alert)].join("\n");
    expect(sent).not.toMatch(SECRETS);
    expect(sent).toContain("Matching this 20% cut would take these products of theirs below a limit the owner set: Morning Ritual.");
    expect(sent).toContain("extra stock to clear");
  });

  it("never go into an email, a Slack post, or the calculator link in them", () => {
    const message = alertMessage({ appUrl: "https://app.example", brandId: "b1", source: "email", secret: SECRET }, [alert], profile);
    const sent = JSON.stringify([renderEmail(message), renderSlack(message)]);
    expect(sent).not.toMatch(SECRETS);
    const link = message.blocks.flatMap((b) => (b.kind === "links" ? b.links : [])).find(({ label }) => label === "Check my profit")!;
    expect(link.href).toMatch(/^https:\/\/app\.example\/calculator#/);
    const claim = readLinkToken(link.href.split("#")[1], SECRET);
    expect(claim).toMatchObject({ act: "calculate", start: { rival: "Peak Roast", item: "House Blend", before: 20, after: 16, cut: 20, theirCurrency: "USD", product: "Morning Ritual", price: 40, currency: "USD" } });
    expect(JSON.stringify(claim)).not.toMatch(SECRETS);
  });

  it("cannot be added to a link by mistake: only the named public parts are kept", () => {
    expect(calculatorStart({ price: 40, unit_cost: 17, costs: COSTS, cut: 250, product: "x".repeat(500), currency: "<b>" })).toEqual({ price: 40, cut: 90, product: "x".repeat(100) });
    expect(calculatorStart(null)).toEqual({});
  });
});

describe("the owner's limit", () => {
  it("rules out matching for the product it touches, and leaves a bundle", () => {
    const posture = postureFor(profile, alert);
    expect(posture).toBe("bundle_preferred");
    expect(priceCutIn("Drop Morning Ritual by 20% today.", posture, "Peak Roast")).not.toBeNull();
    expect(priceCutIn("Drop Morning Ritual by 20% today.", "competitive_match", "Peak Roast")).toBeNull();
    expect(priceCutIn("Offer two bags of Morning Ritual with free shipping.", posture, "Peak Roast")).toBeNull();
  });
  it("changes nothing for a small cut, another product, or something that is not a cut", () => {
    expect(postureFor(profile, { ...alert, delta_pct: -5 })).toBe("competitive_match");
    const two = { ...profile, hero_products: [PRODUCT, { ...PRODUCT, title: "Evening Ritual", costs: undefined }] } as unknown as BrandProfile;
    expect(postureFor(two, { ...alert, matched_product: "Evening Ritual" })).toBe("competitive_match");
    expect(postureFor(profile, { ...alert, event: "sold_out" })).toBe("competitive_match");
    expect(postureFor({ ...profile, pricing_posture: "never_discount" }, alert)).toBe("never_discount");
    expect(postureFor(null, alert)).toBeNull();
    expect(limitNote(profile, { ...alert, delta_pct: -5 })).toBeNull();
  });
  it("holds for every product it could be about, until they say which one", () => {
    const two = { ...profile, hero_products: [PRODUCT, { ...PRODUCT, title: "Evening Ritual", costs: undefined }] } as unknown as BrandProfile;
    expect(postureFor(two, { ...alert, matched_product: null })).toBe("bundle_preferred");
    expect(limitNote(two, { ...alert, matched_product: null })).toContain("Morning Ritual");
    // With one product there is nothing to ask.
    expect(startFor({ ...alert, matched_product: null }, profile)?.product).toBe("Morning Ritual");
    expect(startFor({ ...alert, matched_product: null }, two)?.product).toBeUndefined();
  });
  it("opens the calculator only for a lower price", () => {
    expect(rivalCut(alert)).toBe(20);
    expect(rivalCut({ ...alert, event: null })).toBe(20);
    expect(rivalCut({ ...alert, event: null, signal_type: "catalog_change" })).toBeNull();
    expect(rivalCut({ ...alert, event: null, signal_type: "sku_price_change", delta_pct: 12 })).toBeNull();
    expect(startFor({ ...alert, event: "price_rise", delta_pct: 12 } as Alert, profile)).toBeNull();
    expect(startFor({ ...alert, delta_pct: null } as Alert, profile)).toBeNull();
  });
});

describe("the short answer on an alert", () => {
  it("gives profit when it can, only the limit when that is all there is, and otherwise nothing", () => {
    expect(shortAnswer(PRODUCT, 20, "USD")).toBe("Matching 20% takes your profit on Morning Ritual from $16.22 to $8.22 an order. That's below your limit.");
    expect(shortAnswer({ ...PRODUCT, costs: { ...NO_COSTS, lowest_price: 35 } }, 20, "USD")).toBe("Matching 20% takes Morning Ritual to $32.00, below your lowest price of $35.00.");
    expect(shortAnswer({ ...PRODUCT, costs: undefined }, 20, "USD")).toBeNull();
    expect(shortAnswer(null, 20, "USD")).toBeNull();
  });
  it("compares what shoppers pay only when both are known in the same money", () => {
    const priced = { current_price: 16, currency: "USD", facts: { shipping: { status: "free_over" as const, over: 35, flat: 5 } } };
    const mine = { ...PRODUCT, price: 21, costs: { ...NO_COSTS, shipping_charged: 0 } };
    expect(deliveredLine(priced, mine, "USD")).toBe("With shipping, theirs is $21.00 and yours is $21.00.");
    expect(deliveredLine(priced, mine, "EUR")).toBeNull();
    expect(deliveredLine({ ...priced, facts: { shipping: { status: "free_over", over: 35 } } }, mine, "USD")).toBeNull();
    expect(deliveredLine({ ...priced, facts: { shipping: { status: "not_shown" } } }, mine, "USD")).toBeNull();
  });
});

describe("costs as they are saved", () => {
  const answers = (costs: unknown) => ({ stage: "growth", target_niche: null, pricing_posture: "competitive_match", priority_90d: "protect_margin", active_channels: ["meta_ads"], hero_products: [{ ...PRODUCT, costs }] });
  const saved = (costs: unknown) => {
    const result = checkMerchantProfile(answers(costs));
    return "profile" in result ? (result.profile as { hero_products: HeroProduct[] }).hero_products[0].costs : result;
  };
  it("keeps what is known, drops the rest, and leaves the field out when all are empty", () => {
    expect(saved({ unit_cost: 7, evil: 1 })).toEqual({ ...NO_COSTS, unit_cost: 7 });
    expect(saved(NO_COSTS)).toBeUndefined();
    expect(saved(undefined)).toBeUndefined();
  });
  it.each([[{ unit_cost: -1 }], [{ unit_cost: Number.NaN }], [{ unit_cost: "7" }], [{ stock: "lots" }], ["x"]])("refuses %j instead of quietly losing it", (costs) => {
    expect(JSON.stringify(checkMerchantProfile(answers(costs)))).toMatch(/can't be used/);
  });
});

it("reads amounts the way people type them", () => {
  expect(["12.50", "1,299", "12,50", "$ 40", "₹1,299.00", ".5", "0"].map(parseAmount)).toEqual([12.5, 1299, 12.5, 40, 1299, 0.5, 0]);
  expect(["", "abc", "-4", "1.2.3", "99999999999"].map(parseAmount)).toEqual([null, null, null, null, null]);
  expect([amountText(null), amountText(0), amountText(12.5)]).toEqual(["", "0", "12.5"]);
});
