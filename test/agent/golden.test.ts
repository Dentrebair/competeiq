import { describe, expect, it, vi } from "vitest";

import { CASES } from "@/evals/channel-draft-cases";
import { PLAN_CASES, PLAN_CHANNELS } from "@/evals/launch-plan-cases";
import { runAgent, runChannelAgent } from "@/lib/agent/harness";
import { launchPlanTask, type BlueprintSubject } from "@/lib/blueprint/tasks";

/** The example moves against scripted replies: what must never reach an owner, whichever move and channel. */

const draft = (over: object = {}) => ({
  diagnosis: "Shoppers will compare the two.",
  recommended_move: "Hold your price and lead with what makes yours worth it.",
  execution_steps: ["Update the copy today."],
  asset: { type: "Copy", content: "Made fresh this week.\n[link]" },
  own_products: [],
  sources: ["alert"],
  confidence: "medium",
  ...over,
});
const run = (input: (typeof CASES)[number]["input"], reply: object) =>
  runChannelAgent(input, { signal: new AbortController().signal, callModel: vi.fn().mockResolvedValue({ data: { draft: reply }, usage: {}, model: "m" }) });

describe("example moves", () => {
  it("cover every kind of move, channel and position on discounts", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(30);
    expect(new Set(CASES.map(({ input }) => input.channel)).size).toBe(7);
    expect(new Set(CASES.map(({ input }) => input.event)).size).toBe(9);
    expect(new Set(CASES.map(({ posture }) => posture)).size).toBe(3);
  });

  it.each(CASES.map((c) => [c.name, c] as const))("%s", async (_name, { input, posture }) => {
    expect((await run(input, draft())).outcome).toBe("draft");

    const match = await run(input, draft({ recommended_move: "Match their price this week." }));
    expect(match.outcome).toBe(posture === "competitive_match" ? "draft" : "fallback");

    for (const forbidden of [
      { diagnosis: "They sell 5,000 units a month." },
      { recommended_move: "Charge $12.34 for a bundle." },
      { own_products: ["A Product They Do Not Sell"] },
      { asset: { type: "Copy", content: "See https://elsewhere.example" } },
    ]) {
      expect((await run(input, draft(forbidden))).outcome).toBe("fallback");
    }
  });
});

describe("example launch plans", () => {
  const plan = (subject: BlueprintSubject, over: object = {}) => ({
    entry_price: { row: subject.report.rows.find((row) => row.category === "Coffee" && row.to === null)!.id, rationale: "Fewer products sit here." },
    opening_offer: { type: "bundle", copy: "Two bags roasted this week, delivered together.", rationale: "It raises the order." },
    difference: { gap: "Neither store gives a roast date.", statement: "A roast date on every bag." },
    first_test: { channel: "seo", hypothesis: "People look for fresh coffee.", steps: ["Write one page."] },
    confidence: "medium",
    ...over,
  });
  const tryPlan = async (subject: BlueprintSubject, over?: object) => {
    const callModel = vi.fn().mockResolvedValue({ data: { draft: plan(subject, over) }, usage: {}, model: "m" });
    return (await runAgent(launchPlanTask(subject, PLAN_CHANNELS), { signal: new AbortController().signal, callModel })).outcome;
  };

  it.each(PLAN_CASES.map((c) => [c.name, c] as const))("%s", async (_name, { subject, posture }) => {
    expect(await tryPlan(subject)).toBe("draft");
    const offer = (copy: string) => ({ opening_offer: { type: "bundle", copy, rationale: "x" } });
    expect(await tryPlan(subject, offer("Take [X]% off your first bag."))).toBe(posture === "competitive_match" ? "draft" : "fallback");
    for (const forbidden of [
      offer("Free shipping over $12.34."),
      { entry_price: { row: "r99", rationale: "x" } },
      { difference: { gap: "They ship 5,000 orders a month.", statement: "x" } },
      { own_products: ["A Product They Do Not Sell"] },
    ]) expect(await tryPlan(subject, forbidden), JSON.stringify(forbidden)).toBe("fallback");
  });
});
