import type { Job } from "pg-boss";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { BlueprintReport } from "@/lib/blueprint/report";
import type { JobData } from "@/lib/queue/jobs";

/** build_blueprint with the database, the stores and the model faked. */

const model = vi.hoisted(() => ({ run: vi.fn(), configured: { current: true } }));
vi.mock("@/lib/gemini", async (original) => ({
  ...(await original<typeof import("@/lib/gemini")>()),
  geminiJsonWithUsage: model.run,
  isGeminiConfigured: () => model.configured.current,
}));
const db = vi.hoisted(() => ({
  getWaitingBlueprintBrand: vi.fn(), getBrandProfile: vi.fn(), getBlueprintRivals: vi.fn(), recordGroupingRun: vi.fn(), writeBlueprintReady: vi.fn(), writeBlueprintFailure: vi.fn(),
}));
vi.mock("@/worker/db", () => db);
const stores = vi.hoisted(() => ({ front: vi.fn(), feed: vi.fn() }));
vi.mock("@/lib/blueprint/storefront", () => ({ readStorefront: stores.front }));
vi.mock("@/lib/store-reader", async (original) => ({ ...(await original<typeof import("@/lib/store-reader")>()), readShopifyFeed: stores.feed }));

const { GeminiError } = await import("@/lib/gemini");
const { buildBlueprint } = await import("@/worker/handlers/build-blueprint");

const run = () => buildBlueprint([{ data: { blueprintId: "b1" } } as Job<JobData["build_blueprint"]>]);
const report = () => db.writeBlueprintReady.mock.calls[0][1] as BlueprintReport;

const saw = (title: string, price: string) => ({
  product_handle: title.toLowerCase(), product_title: title, product_type: "Coffee", price_min: price, discount_pct: null, in_stock: true, published_at: "2026-01-01T00:00:00Z",
});
const acme = (over: object = {}) => ({
  id: "c1", name: "Acme", url: "https://acme.example", compat: "compatible", tried: true, checked_at: new Date("2026-12-27T00:00:00Z"),
  collected: { scope: { mode: "whole_store", may_have_more: false } }, currency: "USD", products: [saw("Dark", "10"), saw("Light", "20"), saw("Gift Card", "25")], ...over,
});
const usage = { input_tokens: 1000, output_tokens: 100, thought_tokens: 100, cached_tokens: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  model.configured.current = true;
  model.run.mockResolvedValue({ data: { categories: [{ name: "Whole bean", fits_niche: true, ids: ["p1"] }] }, usage, model: "gemini-3.8-flash" });
  db.getWaitingBlueprintBrand.mockResolvedValue("brand-1");
  db.getBrandProfile.mockResolvedValue({ stage: "early_prelaunch", url: null, currency: "USD", hero_products: [], target_niche: "coffee" });
  db.getBlueprintRivals.mockResolvedValue([acme()]);
  stores.front.mockResolvedValue(null);
});

describe("build_blueprint", () => {
  it("compares what the last check read, and records what the one AI call cost", async () => {
    await run();
    expect(report()).toMatchObject({ grouped_by_ai: true, all: { products: 2 }, rivals: [{ name: "Acme", state: "whole" }], categories: [{ category: "Whole bean" }], own: null });
    expect(model.run).toHaveBeenCalledOnce();
    expect(db.recordGroupingRun).toHaveBeenCalledWith("b1", expect.objectContaining({ outcome: "draft", tokens_in: 1000, tokens_out: 200, cost_usd: expect.any(Number) }));
    expect(stores.feed).not.toHaveBeenCalled();
  });

  it.each([
    [{ scope: { mode: "count", may_have_more: true } }],
    [{ scope: { mode: "whole_store", may_have_more: true } }],
    [null],
  ])("calls a store partly read unless the whole of it was: %j", async (collected) => {
    db.getBlueprintRivals.mockResolvedValue([acme({ collected })]);
    await run();
    expect(report().rivals[0].state).toBe("partial");
  });

  it("reads the owner's own store only once they are selling", async () => {
    db.getBrandProfile.mockResolvedValue({ stage: "early_live", url: "https://mine.example", currency: "USD", hero_products: [{ title: "House" }] });
    stores.feed.mockResolvedValue({ products: [{ title: "House", handle: "house", product_type: "Coffee", variants: [{ price: "15.00" }] }], mayHaveMore: false });
    await run();
    expect(report().positions).toEqual([{ title: "House", price: 15, category: "Whole bean", rival_median: 15, cheaper_pct: 50 }]);
  });

  it.each<[string, () => void, boolean]>([
    ["has no key", () => (model.configured.current = false), false],
    ["is down", () => model.run.mockRejectedValue(new Error("HTTP 500")), false],
    ["was paid for but cut short", () => model.run.mockRejectedValue(Object.assign(new GeminiError("cut short"), { usage })), true],
    ["replies with nothing usable", () => model.run.mockResolvedValue({ data: {}, usage, model: "gemini-3.8-flash" }), true],
  ])("still compares when the AI %s, and says how products were grouped", async (_label, arrange, paid) => {
    arrange();
    await run();
    expect(report()).toMatchObject({ grouped_by_ai: false, categories: [{ category: "Coffee" }] });
    expect(report().caveats.join()).toContain("own category names");
    expect(db.recordGroupingRun).toHaveBeenCalledTimes(paid ? 1 : 0);
    if (paid) expect(db.recordGroupingRun.mock.calls[0][1]).toMatchObject({ outcome: "error" });
  });

  it("keeps the comparison when only the cost could not be recorded, and logs it", async () => {
    db.recordGroupingRun.mockRejectedValue(new Error("denied"));
    await run();
    expect(db.writeBlueprintReady).toHaveBeenCalledOnce();
    expect(console.error).toHaveBeenCalledWith(expect.stringContaining("blueprint_cost_not_recorded"));
  });

  it.each<[string, () => void, string]>([
    ["Store setup is not finished", () => db.getBrandProfile.mockResolvedValue(null), "Finish Store setup"],
    ["nothing has been checked", () => db.getBlueprintRivals.mockResolvedValue([acme({ products: [], checked_at: null, tried: false })]), "Run a check"],
    ["something breaks", () => db.getBlueprintRivals.mockRejectedValue(new Error("down")), "Try again"],
  ])("tells the owner what to do when %s, and spends nothing", async (_label, arrange, message) => {
    arrange();
    await run();
    expect(db.writeBlueprintFailure).toHaveBeenCalledWith("b1", expect.stringContaining(message));
    expect(model.run).not.toHaveBeenCalled();
    expect(db.writeBlueprintReady).not.toHaveBeenCalled();
  });

  it("leaves a finished or stopped one alone", async () => {
    db.getWaitingBlueprintBrand.mockResolvedValue(null);
    await run();
    expect(db.getBlueprintRivals).not.toHaveBeenCalled();
    expect(db.writeBlueprintFailure).not.toHaveBeenCalled();
  });
});
