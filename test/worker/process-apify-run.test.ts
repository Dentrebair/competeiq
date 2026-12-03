import type { Job } from "pg-boss";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { JobData } from "@/lib/queue/jobs";

/**
 * process_apify_run against mocked Apify, model and database — no
 * network, no Postgres. Signal Evaluation itself is covered by
 * test/pipeline/signal-evaluation.parity.test.ts; this file is about the
 * handler's own wiring: fetch → evaluate → interpret → persist, and what
 * happens on each kind of failure.
 */

const model = vi.hoisted(() => ({ json: vi.fn(), configured: { current: true } }));
vi.mock("@/lib/gemini", () => ({
  geminiJson: model.json,
  isGeminiConfigured: () => model.configured.current,
}));

const db = vi.hoisted(() => ({
  getCompetitorForRun: vi.fn(),
  getBaseline: vi.fn(),
  getBrandProfile: vi.fn(),
  recordRunCollected: vi.fn(),
  persistProcessedRun: vi.fn(),
  recordRunError: vi.fn(),
  updateScrapeRunStatus: vi.fn(),
}));
vi.mock("@/worker/db", () => db);

const { processApifyRun } = await import("@/worker/handlers/process-apify-run");

const COMPETITOR = { id: "comp-1", name: "Acme Co" };

function jobFor(runId: string): Job<JobData["process_apify_run"]>[] {
  return [{ data: { runId } } as Job<JobData["process_apify_run"]>];
}

function mockApify(opts: { status?: string; datasetId?: string | null; products?: unknown[] }) {
  const { status = "SUCCEEDED", datasetId = "ds-1", products = [] } = opts;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("/actor-runs/")) {
        return new Response(
          JSON.stringify({ data: { id: "run-x", status, defaultDatasetId: datasetId } }),
          { status: 200 },
        );
      }
      if (url.includes("/datasets/")) {
        return new Response(JSON.stringify(products), { status: 200 });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }),
  );
}

function modelReply(json: string) {
  model.json.mockResolvedValue(JSON.parse(json));
}

const PRICE_CHANGE_PRODUCT = {
  url: "https://acme.example/products/widget",
  title: "Widget",
  priceMin: 20,
  compareAtPrice: null,
  currency: "USD",
};

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APIFY_API_TOKEN = "test-token";
  model.configured.current = true;
  db.getCompetitorForRun.mockResolvedValue(COMPETITOR);
  db.getBaseline.mockResolvedValue([]);
  db.getBrandProfile.mockResolvedValue(null);
  db.recordRunCollected.mockResolvedValue(undefined);
  db.persistProcessedRun.mockResolvedValue(undefined);
  db.recordRunError.mockResolvedValue(undefined);
  db.updateScrapeRunStatus.mockResolvedValue(undefined);
});

describe("processApifyRun", () => {
  it("evaluates, interprets and persists a run with a detected change", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);
    modelReply('{"summary":"Price doubled. Real move.","impact":"Pressures entry price.","recommended_action":"Reprice widget."}');

    await processApifyRun(jobFor("run-1"));

    expect(db.recordRunError).not.toHaveBeenCalled();
    expect(db.persistProcessedRun).toHaveBeenCalledTimes(1);
    const call = db.persistProcessedRun.mock.calls[0][0];
    expect(call.runId).toBe("run-1");
    expect(call.competitorId).toBe("comp-1");
    expect(call.alerts).toHaveLength(1);
    expect(call.alerts[0]).toMatchObject({
      signal_type: "sku_price_change",
      ai_available: true,
      summary: "Price doubled. Real move.",
      dedupe_key: "run-1:sku_price_change:widget",
    });

    expect(call.baseline).toHaveLength(1);
    expect(call.baselineHistory).toEqual([
      expect.objectContaining({ product_handle: "widget", was_new: false, previous_price: 10, current_price: 20 }),
    ]);
    expect(db.updateScrapeRunStatus).toHaveBeenCalledWith("run-1", "processing");
    expect(db.updateScrapeRunStatus).toHaveBeenCalledWith(
      "run-1",
      "succeeded",
      undefined,
      "ds-1",
      "SUCCEEDED",
    );
  });

  it("uses operator-provided business details when interpreting a detected change", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);
    db.getBrandProfile.mockResolvedValue({
      name: "Acme Co",
      categories: ["widgets"],
      price_min: 20,
      price_max: 80,
      currency: "USD",
      priorities: "Protect premium positioning",
      notes: "We avoid discounting below 30% gross margin.",
    });
    modelReply('{"summary":"Competitor raised the price.","impact":"May strengthen our premium position.","recommended_action":"Hold our current price."}');

    await processApifyRun(jobFor("run-context"));

    expect(db.getBrandProfile).toHaveBeenCalledOnce();
    expect(model.json.mock.calls[0][0]).toContain("Protect premium positioning");
    expect(model.json.mock.calls[0][0]).toContain("We avoid discounting below 30% gross margin.");
    expect(model.json.mock.calls[0][2].system).toContain("Use the supplied brand profile");
  });

  describe("business impact score", () => {
    const BRAND = { name: "Acme Co", categories: ["widgets"], priorities: "Protect premium positioning" };
    const reply = (score: unknown) =>
      JSON.stringify({ summary: "s", impact: "i", recommended_action: "r", ...(score === undefined ? {} : { impact_score: score }) });

    const run = async (id: string) => {
      mockApify({ products: [PRICE_CHANGE_PRODUCT] });
      db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);
      await processApifyRun(jobFor(id));
      return db.persistProcessedRun.mock.calls[0][0].alerts[0];
    };

    it("asks for a score, and stores it, when a business profile exists", async () => {
      db.getBrandProfile.mockResolvedValue(BRAND);
      modelReply(reply(72));
      const alert = await run("run-score");
      expect(alert.impact_score).toBe(72);
      expect(model.json.mock.calls[0][1].properties).toHaveProperty("impact_score");
      expect(model.json.mock.calls[0][0]).toContain("impact_score");
    });

    it("does not ask for one, and stores none, without a business profile", async () => {
      db.getBrandProfile.mockResolvedValue(null);
      modelReply(reply(90));
      const alert = await run("run-noscore");
      expect(alert.impact_score).toBeNull();
      expect(model.json.mock.calls[0][1].properties).not.toHaveProperty("impact_score");
    });

    it.each([
      [150, 100],
      [-5, 0],
      [41.6, 42],
      ["64", 64],
    ])("keeps a model score of %s as %s", async (given, expected) => {
      db.getBrandProfile.mockResolvedValue(BRAND);
      modelReply(reply(given));
      expect((await run("run-clamp")).impact_score).toBe(expected);
    });

    it.each([["high"], [null], [undefined], [Number.NaN]])("stores no score when the model gives %s", async (given) => {
      db.getBrandProfile.mockResolvedValue(BRAND);
      modelReply(reply(given));
      expect((await run("run-bad")).impact_score).toBeNull();
    });

    it("does not score the first look at a store, which records a catalogue and rates no move", async () => {
      db.getBrandProfile.mockResolvedValue(BRAND);
      mockApify({ products: [PRICE_CHANGE_PRODUCT] });
      db.getBaseline.mockResolvedValue([]);
      modelReply(reply(80));
      await processApifyRun(jobFor("run-first"));
      const alerts = db.persistProcessedRun.mock.calls[0][0].alerts;
      expect(alerts.length).toBeGreaterThan(0);
      expect(alerts.every((a: { impact_score: number | null }) => a.impact_score === null)).toBe(true);
    });

    it("stores no score when the model call failed", async () => {
      db.getBrandProfile.mockResolvedValue(BRAND);
      model.json.mockRejectedValue(new Error("down"));
      expect((await run("run-fail")).impact_score).toBeNull();
    }, 10_000);
  });

  it("records what the run collected, even on a first run that raises no price alerts", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    await processApifyRun(jobFor("run-collected"));
    expect(db.recordRunCollected).toHaveBeenCalledWith("run-collected", expect.objectContaining({ products: 1, price_min: 20 }));
  });

  it("does not fail the run if the summary cannot be saved", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    db.recordRunCollected.mockRejectedValue(new Error("column does not exist"));
    await processApifyRun(jobFor("run-collected-fail"));
    expect(db.updateScrapeRunStatus).toHaveBeenCalledWith("run-collected-fail", "succeeded", undefined, "ds-1", "SUCCEEDED");
  });

  it("still processes the run, generalised, when the brand profile cannot be read", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);
    db.getBrandProfile.mockRejectedValue(new Error("permission denied for table brand_profile"));
    modelReply('{"summary":"Competitor raised the price.","impact":"Affects category pricing.","recommended_action":"Monitor."}');

    await processApifyRun(jobFor("run-noprofile"));

    expect(model.json.mock.calls[0][2].system).not.toContain("Use the supplied brand profile");
    const call = db.persistProcessedRun.mock.calls[0][0];
    expect(call.alerts[0].ai_available).toBe(true);
    expect(db.updateScrapeRunStatus).toHaveBeenCalledWith("run-noprofile", "succeeded", undefined, "ds-1", "SUCCEEDED");
  });

  it("writes an unclassified alert when the model fails on every retry", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);
    model.json.mockRejectedValue(new Error("the model is down"));

    await processApifyRun(jobFor("run-2"));

    expect(model.json).toHaveBeenCalledTimes(3);
    const call = db.persistProcessedRun.mock.calls[0][0];
    expect(call.alerts[0].ai_available).toBe(false);
    expect(call.alerts[0].recommended_action).toBe("Review the change manually.");
  }, 10_000);

  it("throws and records the error, without persisting, on an empty dataset", async () => {
    mockApify({ products: [] });

    await expect(processApifyRun(jobFor("run-3"))).rejects.toThrow(/empty dataset/);

    expect(db.persistProcessedRun).not.toHaveBeenCalled();
    expect(db.recordRunError).toHaveBeenCalledWith("comp-1", expect.stringMatching(/empty dataset/));
  });

  it("throws and records the error when the run did not succeed", async () => {
    mockApify({ status: "FAILED" });

    await expect(processApifyRun(jobFor("run-4"))).rejects.toThrow(/not SUCCEEDED/);
    expect(db.recordRunError).toHaveBeenCalledWith("comp-1", expect.stringMatching(/not SUCCEEDED/));
    expect(db.updateScrapeRunStatus).toHaveBeenCalledWith(
      "run-4",
      "failed",
      expect.stringMatching(/not SUCCEEDED/),
      undefined,
      "FAILED",
    );
  });

  it("throws and records the error when the run has no dataset", async () => {
    mockApify({ datasetId: null });

    await expect(processApifyRun(jobFor("run-5"))).rejects.toThrow(/no dataset/);
    expect(db.recordRunError).toHaveBeenCalledWith("comp-1", expect.stringMatching(/no dataset/));
  });

  it("throws without recording an error when the competitor cannot be resolved", async () => {
    db.getCompetitorForRun.mockResolvedValue(null);

    await expect(processApifyRun(jobFor("run-6"))).rejects.toThrow(/cannot resolve its competitor/);
    expect(db.recordRunError).not.toHaveBeenCalled();
    expect(db.persistProcessedRun).not.toHaveBeenCalled();
  });

  it("reports no changes as success without persisting anything", async () => {
    // Same price as baseline: no product, catalog or promo signal fires.
    mockApify({ products: [{ ...PRICE_CHANGE_PRODUCT, priceMin: 10 }] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);

    await processApifyRun(jobFor("run-7"));

    expect(model.json).not.toHaveBeenCalled();
    expect(db.persistProcessedRun).toHaveBeenCalledTimes(1);
    expect(db.persistProcessedRun.mock.calls[0][0].alerts).toEqual([]);
    // Baseline still gets recorded even with no signal fired.
    expect(db.persistProcessedRun.mock.calls[0][0].baseline).toHaveLength(1);
  });

  it("writes a baseline-established alert on a competitor's first run, without touching the parity-tested diff branches", async () => {
    // Default beforeEach baseline is already [] — a genuine first run.
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    modelReply('{"summary":"First look at this competitor.","impact":"Baseline for future comparisons.","recommended_action":"None needed yet."}');

    await processApifyRun(jobFor("run-8"));

    expect(db.persistProcessedRun).toHaveBeenCalledTimes(1);
    const call = db.persistProcessedRun.mock.calls[0][0];
    expect(call.alerts).toHaveLength(1);
    expect(call.alerts[0]).toMatchObject({
      signal_type: "catalog_change",
      summary: "First look at this competitor.",
    });
    // The prompt sent to the model must say this is a baseline, not a change —
    // never the normal "products added" wording real diffs get.
    const prompt = model.json.mock.calls[0][0] as string;
    expect(prompt).toContain("FIRST time");
    expect(prompt).not.toContain("products added and");
  });

  it("sends the pinned system prompt and the reply schema, at low thinking", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);
    modelReply('{"severity":"high","summary":"s","impact":"i","recommended_action":"a"}');

    await processApifyRun(jobFor("run-9"));

    const [, schema, options] = model.json.mock.calls[0];
    expect(schema).toMatchObject({ required: ["severity", "summary", "impact", "recommended_action"] });
    expect(options).toMatchObject({ thinking: "low" });
    expect(options.system).toContain("You interpret competitor signals");
  });

  it("saves unclassified alerts at once, without retrying, when no key is configured", async () => {
    model.configured.current = false;
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);
    const started = Date.now();

    await processApifyRun(jobFor("run-10"));

    expect(model.json).not.toHaveBeenCalled();
    expect(Date.now() - started).toBeLessThan(500);
    expect(db.persistProcessedRun.mock.calls[0][0].alerts[0].ai_available).toBe(false);
  });
});
