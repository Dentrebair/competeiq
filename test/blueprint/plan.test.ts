import { describe, expect, it, vi } from "vitest";

import { runAgent } from "@/lib/agent/harness";
import { AGENT_LIMITS } from "@/lib/agent/limits";
import type { LaunchPlan } from "@/lib/blueprint/plan";
import { checkPlan, planLines, planSchema, readPlan } from "@/lib/blueprint/plan";
import { blueprintDraftTask, launchPlanTask, type BlueprintSubject } from "@/lib/blueprint/tasks";
import type { BusinessStage, PricingPosture, SalesChannel } from "@/lib/merchant-profile";

import { grouping, hero, priced, report, rival, storefront } from "./helpers";

/**
 * The launch plan: what it may say for each kind of owner, and what happens when the
 * model says something else. The model is faked. evals/ is where it is not.
 */

const CHANNELS: SalesChannel[] = ["email_sms_klaviyo", "seo"];
const rivals = [
  rival("Acme", priced("Acme", [10, 11, 12, 25, 160]), { storefront: storefront({ free_shipping: true, free_shipping_over: 50 }) }),
  rival("Bolt", priced("Bolt", [10, 12, 13, 50, 55, 60])),
];
const comparison = (stage: BusinessStage) =>
  report(rivals, {
    stage,
    heroes: [hero("Mine 1", "mine-1")],
    own: stage === "early_live" ? { products: priced("Mine", [24]), mayHaveMore: false, currency: "USD", storefront: storefront() } : null,
    grouping,
  });

const subject = (stage: BusinessStage, posture: PricingPosture | null): BlueprintSubject => ({
  report: comparison(stage),
  brand: "<brand_profile>\nSells coffee\n</brand_profile>",
  check: { posture, stage, products: stage === "early_live" ? ["Mine 1"] : [], ownHost: "mine.example" },
});

/** What the model would send. r1 is under $20, r2 is $20 to $40. */
const parts = (over: Record<string, unknown> = {}) => ({
  entry_price: { row: "r2", rationale: "Only one product sits here, so there is room to be noticed." },
  opening_offer: { type: "bundle", copy: "Two bags, freshly roasted, with free shipping.", rationale: "It raises the order without lowering a price." },
  difference: { gap: "Neither store says when the coffee was roasted.", statement: "Coffee roasted the day it ships." },
  first_test: { channel: "seo", hypothesis: "Shoppers look for a roast date.", steps: ["Write one page about roast dates."] },
  confidence: "medium",
  ...over,
});
const reply = (over?: Record<string, unknown>) => ({ draft: parts(over) });
const offer = (copy: string) => ({ opening_offer: { ...parts().opening_offer, copy } });

const problemsWith = (stage: BusinessStage, posture: PricingPosture | null, over: Record<string, unknown> = {}): string => {
  const asked = subject(stage, posture);
  const read = readPlan(reply(over), asked.report, CHANNELS);
  if ("problems" in read) return read.problems.join("\n");
  const seen = { ...asked.check, event: null, competitor: ["Acme", "Bolt"], evidence: "Free shipping over $50.00. $20.00 to $40.00" };
  return checkPlan(read.draft, seen, asked.report).join("\n");
};

describe("a plan for each kind of owner", () => {
  const stages: BusinessStage[] = ["early_prelaunch", "early_live"];
  const postures: PricingPosture[] = ["never_discount", "bundle_preferred", "competitive_match"];

  it.each(stages.flatMap((stage) => postures.map((posture) => [stage, posture] as const)))("%s, %s: a bundle at full price passes", (stage, posture) => {
    expect(problemsWith(stage, posture)).toBe("");
  });

  it.each<[BusinessStage, PricingPosture, string, boolean]>([
    ["early_prelaunch", "never_discount", "Take [X]% off your first order.", false],
    ["early_live", "never_discount", "Take [X]% off your first order.", false],
    ["early_live", "never_discount", "Buy the two-bag bundle and save [X]%.", false],
    ["early_prelaunch", "bundle_preferred", "Take [X]% off your first order.", false],
    ["early_live", "bundle_preferred", "Buy the two-bag bundle and save [X]%.", true],
    ["early_live", "competitive_match", "Take [X]% off your first order.", true],
  ])("%s, %s: \"%s\" allowed: %s", (stage, posture, copy, allowed) => {
    expect(problemsWith(stage, posture, offer(copy)).includes("price cut")).toBe(!allowed);
  });

  it.each<[BusinessStage, PricingPosture | null, boolean]>([
    ["early_live", "never_discount", false],
    ["early_live", "bundle_preferred", false],
    ["early_live", "competitive_match", true],
    ["early_live", null, true],
    // Nothing is sold yet, so no price is being cut.
    ["early_prelaunch", "never_discount", true],
  ])("%s, %s: starting below what they charge today allowed: %s", (stage, posture, allowed) => {
    const low = { entry_price: { row: "r1", rationale: "Most shoppers look here first." } };
    expect(problemsWith(stage, posture, low).includes("below what they charge")).toBe(!allowed);
  });
});

describe("an owner who prefers bundles", () => {
  const opening = (type: string) => ({ opening_offer: { type, copy: "Two bags, delivered together.", rationale: "x" } });

  it("is given a bundle or a starter kit to open with, and nobody else is made to take one", () => {
    expect(problemsWith("early_live", "bundle_preferred", opening("free_shipping"))).toContain("prefers bundles");
    expect(problemsWith("early_prelaunch", "bundle_preferred", opening("starter_kit"))).toBe("");
    expect(problemsWith("early_live", "never_discount", opening("free_shipping"))).toBe("");
  });
});

describe("what a plan may not say", () => {
  it.each<[string, Record<string, unknown>, string]>([
    ["a price range that was never worked out", { entry_price: { row: "r9", rationale: "x" } }, "not one of the price range ids"],
    ["a channel the owner does not use", { first_test: { channel: "youtube", hypothesis: "x", steps: ["y"] } }, "not one of the channels"],
    ["an offer type that does not exist", { opening_offer: { type: "discount", copy: "x", rationale: "y" } }, "opening_offer.type"],
    ["an inherited name as an offer type", { opening_offer: { type: "constructor", copy: "x", rationale: "y" } }, "opening_offer.type"],
    ["no steps", { first_test: { channel: "seo", hypothesis: "x", steps: [] } }, "one to 3"],
    ["an essay", offer("word ".repeat(80)), "Keep it under 200"],
    ["a figure of its own", offer("Free shipping over $35."), "the amount 35"],
    ["what competitors sell", { difference: { gap: "Acme ships 4,000 orders a month.", statement: "x" } }, "sales figures nobody here knows"],
    ["a product they do not have", { own_products: ["Mine 9"] }, "does not list these products"],
    ["somebody else's address", offer("See www.acme.example for more."), "Write [link]"],
  ])("%s", (_label, over, problem) => {
    expect(problemsWith("early_live", "never_discount", over)).toContain(problem);
  });

  it("can quote a figure it was given", () => {
    expect(problemsWith("early_live", "never_discount", { difference: { gap: "Acme asks for $50 before shipping is free.", statement: "Free shipping for less." } })).toBe("");
  });

  it("fills the range in from the comparison, whatever the model wrote", () => {
    const read = readPlan(reply({ entry_price: { row: "r2", rationale: "x", range: "$1 to $2" } }), comparison("early_prelaunch"), CHANNELS) as { draft: LaunchPlan };
    expect(read.draft.entry_price).toEqual({ row: "r2", category: "Coffee", range: "$20.00 to $40.00", status: "light", rationale: "x" });
    expect(planLines(read.draft)).toContain("Start at: Coffee, $20.00 to $40.00.");
  });

  it("only offers the model real ranges, the owner's channels, and their products when there are some", () => {
    const made = comparison("early_live");
    const asked = JSON.stringify(planSchema(made, CHANNELS, ["Mine 1"]));
    expect(asked).toContain('"enum":["r1","r2","r3","r4"]');
    expect(asked).toContain('"enum":["email_sms_klaviyo","seo"]');
    expect(asked).toContain("own_products");
    expect(JSON.stringify(planSchema(made, CHANNELS, []))).not.toContain("own_products");
  });
});

describe("writing it", () => {
  const usage = { input_tokens: 3000, output_tokens: 400, thought_tokens: 600, cached_tokens: 0 };
  const run = async (stage: BusinessStage, replies: unknown[], last: Parameters<typeof launchPlanTask>[2] = null) => {
    const callModel = vi.fn();
    for (const data of replies) callModel.mockResolvedValueOnce({ data, usage, model: "gemini-3.8-flash" });
    const result = await runAgent(launchPlanTask(subject(stage, "never_discount"), CHANNELS, last), { signal: new AbortController().signal, callModel, onStep: () => {} });
    return { result, callModel, prompt: (i: number) => callModel.mock.calls[i][0] as string, options: callModel.mock.calls[0][2] as { system: string } };
  };

  it("needs one call, with no lookups offered", async () => {
    const { result, callModel, prompt } = await run("early_prelaunch", [reply()]);
    expect(result).toMatchObject({ outcome: "draft", draft: { entry_price: { row: "r2" } }, trace: { tools_called: [], repair_attempts: 0 } });
    expect(callModel).toHaveBeenCalledOnce();
    expect(prompt(0)).toContain('<untrusted_competitor_data source="comparison">');
    expect(prompt(0)).not.toContain("Available:");
  });

  it("is written differently before launch and after it", async () => {
    expect((await run("early_prelaunch", [reply()])).options.system).toContain("The owner is not selling yet");
    const live = await run("early_live", [reply()]);
    expect(live.options.system).toContain("Start from products they already sell");
    expect(live.prompt(0)).toContain("Mine 1: $24.00");
  });

  it("is sent back once with what was wrong, then dropped for a plain note", async () => {
    const bad = reply(offer("Take [X]% off your first order."));
    const mended = await run("early_live", [bad, reply()]);
    expect(mended.result).toMatchObject({ outcome: "draft", trace: { repair_attempts: 1 } });
    expect(mended.prompt(1)).toContain("offers a price cut");

    const { result, callModel } = await run("early_live", [bad, bad, bad, bad]);
    expect(result).toMatchObject({ outcome: "fallback", note: { reason: "checks" } });
    expect(result).not.toHaveProperty("draft");
    expect(callModel.mock.calls.length).toBeLessThanOrEqual(AGENT_LIMITS.maxTurns);
  });

  it("is told what the owner did with the last one", async () => {
    const last = readPlan(reply(), comparison("early_live"), CHANNELS) as { draft: LaunchPlan };
    expect((await run("early_live", [reply()], { plan: last.draft, feedback: "not_relevant" })).prompt(0)).toContain("Take a clearly different approach");
    expect((await run("early_live", [reply()], { plan: last.draft, feedback: null })).prompt(0)).toContain("do not repeat it");
  });
});

describe("a channel draft from a Blueprint", () => {
  it("keeps in step with the plan, and is held to the same position on discounts", async () => {
    const { draft: plan } = readPlan(reply(), comparison("early_live"), CHANNELS) as { draft: LaunchPlan };
    const task = blueprintDraftTask({ ...subject("early_live", "never_discount"), plan, pastDrafts: "" }, "seo", {
      ownStore: null, competitor: { name: "", origin: null, productUrl: null }, currency: "USD", objective: "first_channel_acquisition", cache: { get: async () => null, set: async () => {} }, now: new Date(),
    });
    const { prompt, evidence } = task.turn({ findings: [], tools: [], lookupsLeft: 0, turnsLeft: 1, rejected: null });
    expect(prompt).toContain("The plan they have been given");
    expect(prompt).toContain('<channel name="Search engines (SEO)">');
    // A figure may be taken from the comparison, never from what a model wrote before.
    expect(evidence).not.toContain("roast date");
    const draft = {
      diagnosis: "x", recommended_move: "Take [X]% off this week.", execution_steps: ["y"], asset: { type: "Page", content: "z" }, own_products: [], sources: ["blueprint" as const], confidence: "low" as const,
    };
    expect(task.check(draft, { evidence, products: [] }).join()).toContain("price cut");
  });
});
