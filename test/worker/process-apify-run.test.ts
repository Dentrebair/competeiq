import type { Job } from "pg-boss";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { JobData } from "@/lib/queue/jobs";

/**
 * process_apify_run against mocked Apify, model and database — no
 * network, no Postgres. The rules themselves are covered by
 * test/pipeline/growth-rules.test.ts; this file is about the
 * handler's own wiring: fetch → evaluate → interpret → persist, and what
 * happens on each kind of failure.
 */

const model = vi.hoisted(() => ({ json: vi.fn(), configured: { current: true } }));
const usage = { input_tokens: 1000, output_tokens: 100, thought_tokens: 100, cached_tokens: 0 };
vi.mock("@/lib/gemini", async (original) => ({
  ...(await original<typeof import("@/lib/gemini")>()),
  geminiJsonWithUsage: async (...args: unknown[]) => ({ data: await model.json(...args), usage, model: "gemini-3.8-flash" }),
  isGeminiConfigured: () => model.configured.current,
}));

const db = vi.hoisted(() => ({
  getCompetitorForRun: vi.fn(),
  getBaseline: vi.fn(),
  getBrandProfile: vi.fn(),
  getSellouts: vi.fn(),
  getRivalPromos: vi.fn(),
  getHeldCuts: vi.fn(),
  getUnitsLeft: vi.fn(),
  recordRunCollected: vi.fn(),
  persistProcessedRun: vi.fn(),
  recordRunError: vi.fn(),
  updateScrapeRunStatus: vi.fn(),
  recordWorkerAiUse: vi.fn(),
}));
vi.mock("@/worker/db", () => db);
const queue = vi.hoisted(() => ({ enqueueFromWorker: vi.fn() }));
vi.mock("@/worker/queue-client", () => queue);
const ads = vi.hoisted(() => ({ lookAtAds: vi.fn() }));
vi.mock("@/worker/meta-ads", () => ads);
const pages = vi.hoisted(() => ({ status: 200 }));
vi.mock("@/lib/polite-get", () => ({
  PAUSE_MS: 0,
  wait: async () => {},
  politeGet: async (url: string) => ({ ok: true, status: pages.status, contentType: "text/html", body: "", finalUrl: url }),
}));

const { processApifyRun } = await import("@/worker/handlers/process-apify-run");

const COMPETITOR = { id: "comp-1", name: "Acme Co", brandId: "brand-1", domain: "acme.example", url: "https://acme.example", facebookPage: null };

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
  db.getSellouts.mockResolvedValue(new Map());
  db.getRivalPromos.mockResolvedValue([]);
  db.getHeldCuts.mockResolvedValue([]);
  db.recordRunCollected.mockResolvedValue(undefined);
  db.getUnitsLeft.mockResolvedValue(new Map());
  db.persistProcessedRun.mockResolvedValue([]);
  queue.enqueueFromWorker.mockResolvedValue("job");
  ads.lookAtAds.mockResolvedValue({ ok: false, reason: "off" });
  pages.status = 200;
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

  it("reads the competitor's own brand, and files what the check and its AI calls cost under it", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT, { ...PRICE_CHANGE_PRODUCT, url: "https://acme.example/products/gadget", title: "Gadget" }] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }, { product_handle: "gadget", last_price: 10 }]);
    modelReply('{"summary":"s","impact":"i","recommended_action":"r"}');

    await processApifyRun(jobFor("run-1"));

    const calls = model.json.mock.calls.length;
    expect(calls).toBeGreaterThan(0);
    expect(db.getBrandProfile).toHaveBeenCalledWith("brand-1");
    expect(queue.enqueueFromWorker).toHaveBeenCalledWith("record_run_cost", { runId: "run-1" }, expect.anything());
    expect(db.recordWorkerAiUse).toHaveBeenCalledExactlyOnceWith("brand-1", {
      purpose: "alert_summary", model: "gemini-3.8-flash", tokens_in: 1000 * calls, tokens_out: 200 * calls, cost_usd: expect.closeTo(0.003 * calls),
    });
  });

  it("records the cost of a run that failed, and does not fail one whose cost cannot be saved", async () => {
    mockApify({ status: "FAILED" });
    await expect(processApifyRun(jobFor("run-f"))).rejects.toThrow(/FAILED/);
    expect(queue.enqueueFromWorker).toHaveBeenCalledWith("record_run_cost", { runId: "run-f" }, expect.anything());

    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    queue.enqueueFromWorker.mockRejectedValueOnce(new Error("down"));
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 20 }]);
    await processApifyRun(jobFor("run-ok"));
    expect(db.updateScrapeRunStatus).toHaveBeenCalledWith("run-ok", "succeeded", undefined, "ds-1", "SUCCEEDED");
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

  describe("an owner who never discounts", () => {
    const answer = (recommended_action: string) => ({ summary: "s", impact: "i", recommended_action, impact_score: 50, move_channel: "store" });
    const run = async () => {
      mockApify({ products: [PRICE_CHANGE_PRODUCT] });
      db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 40 }]);
      db.getBrandProfile.mockResolvedValue({ name: "Acme Co", pricing_posture: "never_discount" });
      await processApifyRun(jobFor("run-posture"));
      return db.persistProcessedRun.mock.calls[0][0].alerts[0];
    };

    it("asks again when told to cut a price, saying what was wrong", async () => {
      model.json.mockResolvedValueOnce(answer("Match their price.")).mockResolvedValueOnce(answer("Add free shipping."));
      expect(await run()).toMatchObject({ recommended_action: "Add free shipping.", ai_available: true });
      expect(model.json.mock.calls[1][0]).toMatch(/"Match their price"[\s\S]*ruled out price cuts/);
    });

    it("saves the alert without an action when it insists", async () => {
      model.json.mockResolvedValue(answer("Match their price."));
      expect(await run()).toMatchObject({ summary: "s", recommended_action: "", move_channel: null, ai_available: true });
      expect(model.json).toHaveBeenCalledTimes(2);
    });
  });

  describe("the owner's main products", () => {
    const BRAND = {
      name: "Acme Co",
      active_channels: ["email_sms_klaviyo"],
      hero_products: [{ title: "Morning Ritual", handle: null, price: 21, category: null, margin_tier: null }],
    };
    const run = async (reply: object) => {
      mockApify({ products: [PRICE_CHANGE_PRODUCT] });
      db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);
      db.getBrandProfile.mockResolvedValue(BRAND);
      modelReply(JSON.stringify({ summary: "s", impact: "i", recommended_action: "r", ...reply }));
      await processApifyRun(jobFor("run-match"));
      return db.persistProcessedRun.mock.calls[0][0].alerts[0];
    };

    it("asks which one the change competes with, and where to act", async () => {
      const alert = await run({ matched_product: "morning ritual", move_channel: "email_sms_klaviyo" });
      expect(alert).toMatchObject({ severity: "high", matched_product: "Morning Ritual", move_channel: "email_sms_klaviyo" });
      const [prompt, schema] = model.json.mock.calls[0];
      expect(schema.properties.matched_product.enum).toEqual(["Morning Ritual", "none"]);
      expect(schema.properties.move_channel.enum).toEqual(["store", "email_sms_klaviyo"]);
      expect(prompt).toContain("matched_product");
    });

    it("lowers a change that touches none of them, and keeps what it was", async () => {
      const alert = await run({ matched_product: "none", move_channel: "store" });
      expect(alert).toMatchObject({ severity: "low", matched_product: null, facts: { lowered_from: "high" } });
    });

    it.each([["Evening Ritual"], [undefined], [7]])("does not lower on an answer that is not on the list: %s", async (answer) => {
      const alert = await run({ matched_product: answer, move_channel: "tiktok_ads_shop" });
      expect(alert).toMatchObject({ severity: "high", matched_product: null, move_channel: null });
      expect(alert.facts).not.toHaveProperty("lowered_from");
    });

    it("does not lower anything when the model could not be reached", async () => {
      model.configured.current = false;
      expect(await run({})).toMatchObject({ severity: "high", ai_available: false });
    });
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

  it("raises no alert for a signal that is switched off, but keeps its Baseline current", async () => {
    db.getCompetitorForRun.mockResolvedValue({ ...COMPETITOR, requestedSignals: null, enabledSignals: ["inventory_status"] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });

    await processApifyRun(jobFor("run-off"));

    const saved = db.persistProcessedRun.mock.calls[0][0];
    expect(saved.alerts).toEqual([]);
    expect(saved.baseline[0].last_price).toBe(20);
  });

  describe("the owner's choice of products", () => {
    const scopeOf = (over: object = {}) => ({
      mode: "count",
      version: 2,
      chosen: 5,
      handles: [],
      read_by: "catalogue",
      read_limit: 5,
      ...over,
    });
    const MUG = { ...PRICE_CHANGE_PRODUCT, url: "https://acme.example/products/mug", title: "Mug" };

    it("stamps the products a first check picked, and records what was found against what was chosen", async () => {
      db.getCompetitorForRun.mockResolvedValue({ ...COMPETITOR, scope: scopeOf() });
      mockApify({ products: [PRICE_CHANGE_PRODUCT, MUG] });

      await processApifyRun(jobFor("run-pick"));

      const saved = db.persistProcessedRun.mock.calls[0][0];
      expect(saved.baseline.map((row: { scope_version: number }) => row.scope_version)).toEqual([2, 2]);
      expect(saved.observations).toHaveLength(2);
      expect(db.recordRunCollected).toHaveBeenCalledWith(
        "run-pick",
        expect.objectContaining({ products: 2, scope: { mode: "count", chosen: 5, monitoring: 2, may_have_more: false, missing: 0 } }),
      );
    });

    it("only starts the clock the first time a product is missing", async () => {
      db.getCompetitorForRun.mockResolvedValue({ ...COMPETITOR, scope: scopeOf({ mode: "whole_store", chosen: null, read_limit: 500 }) });
      db.getBaseline.mockResolvedValue([
        { product_handle: "widget", last_price: 20, scope_version: 2 },
        { product_handle: "mug", last_price: 20, scope_version: 2 },
      ]);
      mockApify({ products: [PRICE_CHANGE_PRODUCT] });

      await processApifyRun(jobFor("run-missing"));

      expect(db.persistProcessedRun.mock.calls[0][0]).toMatchObject({ alerts: [], removed: undefined, newlyMissing: ["mug"] });
    });

    it("reports a removal once it has lasted, and takes the product out of the monitored set", async () => {
      db.getCompetitorForRun.mockResolvedValue({ ...COMPETITOR, scope: scopeOf({ mode: "whole_store", chosen: null, read_limit: 500 }) });
      db.getBaseline.mockResolvedValue([
        { product_handle: "widget", last_price: 20, scope_version: 2 },
        { product_handle: "mug", last_price: 20, scope_version: 2, missing_since: new Date(Date.now() - 3 * 86_400_000) },
      ]);
      mockApify({ products: [PRICE_CHANGE_PRODUCT] });
      modelReply('{"summary":"s","impact":"i","recommended_action":"r"}');

      await processApifyRun(jobFor("run-removed"));

      const saved = db.persistProcessedRun.mock.calls[0][0];
      expect(saved.alerts.map((a: { signal_type: string }) => a.signal_type)).toEqual(["catalog_change"]);
      expect(saved.removed).toEqual({ scopeVersion: 2, handles: ["mug"] });
    });

    it("leaves the monitored set alone when this run was not checking the catalogue", async () => {
      db.getCompetitorForRun.mockResolvedValue({
        ...COMPETITOR,
        requestedSignals: ["sku_price_change"],
        scope: scopeOf({ mode: "whole_store", chosen: null, read_limit: 500 }),
      });
      db.getBaseline.mockResolvedValue([{ product_handle: "mug", last_price: 20, scope_version: 2 }]);
      mockApify({ products: [PRICE_CHANGE_PRODUCT] });

      await processApifyRun(jobFor("run-partial"));

      const saved = db.persistProcessedRun.mock.calls[0][0];
      expect(saved.alerts).toEqual([]);
      expect(saved.removed).toBeUndefined();
      expect(saved.newlyMissing).toEqual([]);
      expect(saved.baseline[0]).toMatchObject({ product_handle: "widget", scope_version: null });
    });

    it("explains a refused read in words the owner can use, and saves nothing", async () => {
      db.getCompetitorForRun.mockResolvedValue({ ...COMPETITOR, scope: scopeOf({ read_by: "names", read_limit: 26 }) });
      mockApify({ products: [] });

      await expect(processApifyRun(jobFor("run-refused"))).rejects.toThrow(/did not return any of the products/);
      expect(db.persistProcessedRun).not.toHaveBeenCalled();
    });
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

  it("writes a baseline-established alert on a competitor's first run", async () => {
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

  describe("checking a sell-out before telling anyone", () => {
    const product = (over: object) => ({ ...PRICE_CHANGE_PRODUCT, ...over });
    const soldOut = product({ available: false, fullyOutOfStock: true });
    const inStock = { product_handle: "widget", product_title: "Widget", product_url: PRICE_CHANGE_PRODUCT.url, last_price: 20, last_in_stock: true, last_sold_out_pct: 0 };
    const FOUND = { ok: true, complete: true, ads: [{ id: "1", text: "x", hook: "Get it.", links: [PRICE_CHANGE_PRODUCT.url], started: "2026-12-01", catalogue: false, url: "https://www.facebook.com/ads/library/?id=1" }] };
    const sellOut = async () => {
      mockApify({ products: [soldOut] });
      db.getBaseline.mockResolvedValue([inStock]);
      await processApifyRun(jobFor("run-s"));
      return db.persistProcessedRun.mock.calls[0][0];
    };

    it("saves what was found of their ads with the alert, and hands it over to be sent", async () => {
      ads.lookAtAds.mockResolvedValue(FOUND);
      db.persistProcessedRun.mockResolvedValue(["41"]);
      modelReply('{"summary":"Sold out.","impact":"i","recommended_action":"r"}');
      const saved = await sellOut();
      expect(saved.alerts[0]).toMatchObject({ event: "sold_out", facts: { page_check: "opened", ads: { status: "found", dead_end: "sold_out" } } });
      expect(queue.enqueueFromWorker).toHaveBeenCalledWith("send_message", { kind: "alerts", brandId: "brand-1", alertIds: ["41"] }, { singletonKey: "run-s" });
    });

    it("says nothing when the page is gone, and keeps the stock it knew", async () => {
      pages.status = 404;
      const saved = await sellOut();
      expect(saved.alerts).toEqual([]);
      expect(saved.baseline[0]).toMatchObject({ last_in_stock: true, last_sold_out_pct: 0 });
      expect(ads.lookAtAds).not.toHaveBeenCalled();
      expect(queue.enqueueFromWorker).not.toHaveBeenCalledWith("send_message", expect.anything(), expect.anything());
    });

    it("does not let the model say they are advertising when nobody knows", async () => {
      model.json
        .mockResolvedValueOnce({ summary: "Sold out while they are running Meta ads.", impact: "i", recommended_action: "r" })
        .mockResolvedValueOnce({ summary: "Sold out. They are actively running paid ads for it.", impact: "Shoppers need another option.", recommended_action: "Bid on the exact term." });
      const saved = await sellOut();
      expect(model.json).toHaveBeenCalledTimes(2);
      expect(model.json.mock.calls[1][0]).toContain("Do not say they are advertising");
      expect(saved.alerts[0]).toMatchObject({ summary: "Sold out.", impact: "Shoppers need another option.", recommended_action: "Bid on the exact term." });
    });

    it("still finishes a check whose alerts could not be queued to send", async () => {
      db.persistProcessedRun.mockResolvedValue(["41"]);
      queue.enqueueFromWorker.mockRejectedValue(new Error("queue down"));
      modelReply('{"summary":"Sold out.","impact":"i","recommended_action":"r"}');
      await sellOut();
      expect(db.updateScrapeRunStatus).toHaveBeenLastCalledWith("run-s", "succeeded", undefined, "ds-1", "SUCCEEDED");
    });

    it("reads the stock-count scraper's shape, and gives units as before and now", async () => {
      db.getUnitsLeft.mockResolvedValue(new Map([["widget", { units: 42, on: "2026-12-27T00:00:00.000Z" }]]));
      modelReply('{"summary":"Sold out.","impact":"i","recommended_action":"r"}');
      mockApify({ products: [product({ available: false, fullyOutOfStock: true, inventoryAccuracy: "exact", inventoryCount: 0, variants: [{ id: "1", title: "60ct", price: { current: 2000, previous: 0, stockStatus: "OutOfStock" } }] })] });
      db.getBaseline.mockResolvedValue([inStock]);
      await processApifyRun(jobFor("run-u"));
      const saved = db.persistProcessedRun.mock.calls[0][0];
      expect(saved.alerts[0].facts.stock).toEqual({ before: 42, now: 0, since: "2026-12-27T00:00:00.000Z" });
      expect(saved.observations[0]).toMatchObject({ units_left: 0, variants: [{ price: 20, compare_at: null, available: false }] });
    });
  });
});
