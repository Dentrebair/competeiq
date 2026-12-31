import type { Job } from "pg-boss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { JobData } from "@/lib/queue/jobs";

/**
 * process_apify_run against mocked Apify, model and database — no
 * network, no Postgres. The rules themselves are covered by
 * test/pipeline/growth-rules.test.ts; this file is about the
 * handler's own wiring: fetch → evaluate → persist, and what happens on each kind of failure.
 * A check never calls a model (ADR-0015), so the one here fails every test that does.
 */

const model = vi.hoisted(() => ({ json: vi.fn() }));
vi.mock("@/lib/gemini", async (original) => ({
  ...(await original<typeof import("@/lib/gemini")>()),
  geminiJson: model.json,
  geminiJsonWithUsage: model.json,
  geminiStream: model.json,
  isGeminiConfigured: () => true,
}));

const db = vi.hoisted(() => ({
  getCompetitorForRun: vi.fn(),
  getBaseline: vi.fn(),
  getSellouts: vi.fn(),
  getSaleChecks: vi.fn(),
  getRivalPromos: vi.fn(),
  getHeldCuts: vi.fn(),
  getUnitsLeft: vi.fn(),
  recordRunCollected: vi.fn(),
  persistProcessedRun: vi.fn(),
  recordRunError: vi.fn(),
  updateScrapeRunStatus: vi.fn(),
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
  db.getCompetitorForRun.mockResolvedValue(COMPETITOR);
  db.getBaseline.mockResolvedValue([]);
  db.getSellouts.mockResolvedValue(new Map());
  db.getSaleChecks.mockResolvedValue({ checks: [], since: null });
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

afterEach(() => expect(model.json).not.toHaveBeenCalled());

describe("processApifyRun", () => {
  it("saves a change as what was measured, with nothing written by AI", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    db.getBaseline.mockResolvedValue([{ product_handle: "widget", last_price: 10 }]);

    await processApifyRun(jobFor("run-1"));

    expect(db.recordRunError).not.toHaveBeenCalled();
    expect(db.persistProcessedRun).toHaveBeenCalledTimes(1);
    const call = db.persistProcessedRun.mock.calls[0][0];
    expect(call.runId).toBe("run-1");
    expect(call.competitorId).toBe("comp-1");
    expect(call.alerts).toHaveLength(1);
    expect(call.alerts[0]).toMatchObject({
      signal_type: "sku_price_change",
      severity: "high",
      ai_available: true,
      summary: "They raised the price of Widget by 100%, from $10.00 to $20.00.",
      impact: null,
      recommended_action: "",
      matched_product: null,
      move_channel: null,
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

  it("asks for the cost of the run to be read once Apify has added it up", async () => {
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });
    await processApifyRun(jobFor("run-1"));
    expect(queue.enqueueFromWorker).toHaveBeenCalledWith("record_run_cost", { runId: "run-1" }, expect.anything());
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

    expect(db.persistProcessedRun).toHaveBeenCalledTimes(1);
    expect(db.persistProcessedRun.mock.calls[0][0].alerts).toEqual([]);
    // Baseline still gets recorded even with no signal fired.
    expect(db.persistProcessedRun.mock.calls[0][0].baseline).toHaveLength(1);
  });

  it("writes a baseline-established alert on a competitor's first run", async () => {
    // Default beforeEach baseline is already [] — a genuine first run.
    mockApify({ products: [PRICE_CHANGE_PRODUCT] });

    await processApifyRun(jobFor("run-8"));

    expect(db.persistProcessedRun).toHaveBeenCalledTimes(1);
    const call = db.persistProcessedRun.mock.calls[0][0];
    expect(call.alerts).toHaveLength(1);
    expect(call.alerts[0]).toMatchObject({
      signal_type: "catalog_change",
      event: "first_check",
      // A baseline is not a change, so it never reads as products being added.
      summary: expect.stringMatching(/^This was our first look at this store, so there is nothing to compare yet\. We saved 1 product\./),
    });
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

    it("still finishes a check whose alerts could not be queued to send", async () => {
      db.persistProcessedRun.mockResolvedValue(["41"]);
      queue.enqueueFromWorker.mockRejectedValue(new Error("queue down"));
      await sellOut();
      expect(db.updateScrapeRunStatus).toHaveBeenLastCalledWith("run-s", "succeeded", undefined, "ds-1", "SUCCEEDED");
    });

    it("reads the stock-count scraper's shape, and gives units as before and now", async () => {
      db.getUnitsLeft.mockResolvedValue(new Map([["widget", { units: 42, on: "2026-12-27T00:00:00.000Z" }]]));
      mockApify({ products: [product({ available: false, fullyOutOfStock: true, inventoryAccuracy: "exact", inventoryCount: 0, variants: [{ id: "1", title: "60ct", price: { current: 2000, previous: 0, stockStatus: "OutOfStock" } }] })] });
      db.getBaseline.mockResolvedValue([inStock]);
      await processApifyRun(jobFor("run-u"));
      const saved = db.persistProcessedRun.mock.calls[0][0];
      expect(saved.alerts[0].facts.stock).toEqual({ before: 42, now: 0, since: "2026-12-27T00:00:00.000Z" });
      expect(saved.observations[0]).toMatchObject({ units_left: 0, variants: [{ price: 20, compare_at: null, available: false }] });
    });
  });
});
