import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ObservationRow } from "@/lib/pipeline/product-observations";
import type { RunScope } from "@/lib/pipeline/run-scope";
import type { AlertRow, BaselineRow } from "@/lib/pipeline/signal-evaluation";
import { SIGNAL_TYPES } from "@/lib/signals";

import { asLogin, login } from "./logins";

/**
 * The worker's own SQL, run as the restricted `pipeline_worker` role against the
 * real schema, grants and row-level security (npm run test:queue builds it from
 * every migration).
 *
 * This is the layer mocks cannot cover. A missing grant or policy does not fail a
 * unit test; it fails in production — once as "permission denied for table
 * signal_configs", and once, far worse, as UPDATEs that matched no rows and
 * reported success while runs sat "stuck" and credits burned.
 */

const WORKER_URL = process.env.QUEUE_TEST_WORKER_URL ?? "";
const ADMIN_URL = process.env.QUEUE_TEST_ADMIN_URL ?? "";

describe.skipIf(!WORKER_URL || !ADMIN_URL)("worker database access", () => {
  let admin: Client;
  let db: typeof import("@/worker/db");
  let competitorId: string;
  let brandId: string;

  const row = async <T>(sql: string, params: unknown[] = []) => (await admin.query(sql, params)).rows[0] as T;

  const alertFor = (signal: string, key: string): AlertRow => ({
    competitor_id: competitorId,
    competitor_name: "Acme",
    signal_type: signal,
    severity: "medium",
    summary: `a ${signal} change`,
    impact: null,
    recommended_action: "Watch it",
    product_title: "Tee",
    product_handle: "tee",
    product_url: "https://acme.example/products/tee",
    currency: "USD",
    previous_price: 10,
    current_price: 8,
    delta_pct: -20,
    ai_available: true,
    dedupe_key: key,
    event: "price_cut",
    facts: {},
    matched_product: null,
    move_channel: null,
  });

  const persist = (alerts: AlertRow[], runId = "run-x") =>
    db.persistProcessedRun({ runId, competitorId, alerts, baseline: [], baselineHistory: [] });

  beforeAll(async () => {
    process.env.PIPELINE_WORKER_DATABASE_URL = WORKER_URL;
    db = await import("@/worker/db");
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    brandId = (await row<{ id: string }>("select id from public.brands")).id;
  });

  afterAll(async () => {
    await db.getPipelineDb().end();
    await admin?.end();
  });

  it("has every permission the worker checks for when it starts", async () => {
    const { missingPrivileges } = await import("@/worker/privilege-check");
    expect(await missingPrivileges((text, values) => db.getPipelineDb().query(text, values))).toEqual([]);
  });

  beforeEach(async () => {
    await admin.query("truncate public.competitors cascade");
    competitorId = (
      await row<{ id: string }>(
        "insert into public.competitors (name, domain, url) values ('Acme','acme.example','https://acme.example') returning id",
      )
    ).id;
    for (const signal of SIGNAL_TYPES) {
      await admin.query(
        "insert into public.signal_configs (competitor_id, signal_type, frequency_hours, enabled) values ($1,$2,24,true)",
        [competitorId, signal],
      );
    }
  });

  describe("scrape_runs", () => {
    it("records a run and moves it through its states, and the writes actually land", async () => {
      await db.recordScrapeRun("run-1", competitorId, ["sku_price_change"], 1);
      await db.updateScrapeRunStatus("run-1", "processing");
      let run = await row<{ status: string; completed_at: string | null }>("select * from public.scrape_runs where run_id = 'run-1'");
      expect(run).toMatchObject({ status: "processing", completed_at: null });

      await db.updateScrapeRunStatus("run-1", "succeeded", undefined, "dataset-1", "SUCCEEDED");
      run = await row("select * from public.scrape_runs where run_id = 'run-1'");
      expect(run).toMatchObject({ status: "succeeded", dataset_id: "dataset-1", apify_status: "SUCCEEDED" });
      expect(run.completed_at).not.toBeNull();
    });

    it("keeps the pre-check's refusal as a visible failed run", async () => {
      await db.recordScrapeRun("blocked:abc", competitorId);
      await db.updateScrapeRunStatus("blocked:abc", "failed", "The store is password-protected.");

      const run = await row<{ status: string; error: string }>("select * from public.scrape_runs where run_id = 'blocked:abc'");
      expect(run).toMatchObject({ status: "failed", error: "The store is password-protected." });
    });

    it("says so loudly when an update matches no row, instead of reporting success", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});

      await db.updateScrapeRunStatus("no-such-run", "succeeded");

      expect(spy).toHaveBeenCalledWith(expect.stringContaining("scrape_run_update_matched_no_row"));
      spy.mockRestore();
    });
  });

  describe("signal change tracking", () => {
    it("stamps every signal as checked, but only the ones that produced an alert as changed", async () => {
      await persist([alertFor("sku_price_change", "k1")]);

      const configs = (
        await admin.query<{ signal_type: string; last_checked_at: Date | null; last_change_at: Date | null; change_count_30d: number }>(
          "select signal_type, last_checked_at, last_change_at, change_count_30d from public.signal_configs where competitor_id = $1",
          [competitorId],
        )
      ).rows;

      expect(configs.every((c) => c.last_checked_at !== null)).toBe(true);
      const changed = configs.filter((c) => c.last_change_at !== null).map((c) => c.signal_type);
      expect(changed).toEqual(["sku_price_change"]);
      expect(configs.find((c) => c.signal_type === "sku_price_change")?.change_count_30d).toBe(1);
      expect(configs.find((c) => c.signal_type === "catalog_change")?.change_count_30d).toBe(0);
    });

    it("recounts changes over a true 30-day window rather than only ever incrementing", async () => {
      await admin.query(
        `insert into public.alerts (workflow, competitor_id, competitor_name, signal_type, severity, summary, recommended_action, ai_available, dedupe_key, created_at)
         values ('worker', $1, 'Acme', 'sku_price_change', 'medium', 'old', 'x', true, 'old-1', now() - interval '45 days')`,
        [competitorId],
      );

      await persist([alertFor("sku_price_change", "k1")]);
      await persist([alertFor("sku_price_change", "k2")], "run-y");

      const price = await row<{ change_count_30d: number }>(
        "select change_count_30d from public.signal_configs where competitor_id = $1 and signal_type = 'sku_price_change'",
        [competitorId],
      );
      expect(price.change_count_30d).toBe(2);
    });

    it("clears a recorded error on success, and records one on failure", async () => {
      await db.recordRunError(competitorId, "boom");
      expect((await row<{ n: string }>("select count(*)::text as n from public.signal_configs where last_error = 'boom'")).n).toBe("8");

      await persist([]);
      expect((await row<{ n: string }>("select count(*)::text as n from public.signal_configs where last_error is not null")).n).toBe("0");
    });

    it("leaves the alert and its dedupe key in place", async () => {
      await persist([alertFor("promo_discount", "same-key")]);
      await persist([alertFor("promo_discount", "same-key")], "run-y");

      expect((await row<{ n: string }>("select count(*)::text as n from public.alerts where dedupe_key = 'same-key'")).n).toBe("1");
    });
  });

  describe("the owner's choice of products", () => {
    const product = (handle: string, over: Partial<BaselineRow> = {}): BaselineRow => ({
      competitor_id: competitorId,
      product_handle: handle,
      product_title: handle,
      product_url: `https://acme.example/products/${handle}`,
      currency: "USD",
      last_price: 20,
      last_in_stock: true,
      last_discount_pct: 0,
      last_regular_price: 20,
      last_sold_out_pct: 0,
      published_at: "2026-12-22T09:35:27-05:00",
      scope_version: 1,
      last_seen_at: "2026-12-28T00:00:00.000Z",
      ...over,
    });
    const save = (over: Partial<Parameters<typeof db.persistProcessedRun>[0]>, runId = "run-x") =>
      db.persistProcessedRun({ runId, competitorId, alerts: [], baseline: [], baselineHistory: [], ...over });
    const tracked = async (version: number) =>
      (await db.getTrackedProducts(competitorId, version)).map((row) => row.product_handle).sort();

    it("gives an existing competitor the five products it had, and the run keeps the choice it started with", async () => {
      expect(await db.getScrapeTarget(competitorId)).toMatchObject({ scope: { mode: "count", limit: 5 }, scopeVersion: 1, autoCheck: false });

      const scope: RunScope = { mode: "count", version: 1, chosen: 5, handles: [], read_by: "catalogue", read_limit: 5 };
      await db.recordScrapeRun("run-s", competitorId, undefined, 0, scope);
      await db.recordScrapeRun("run-old", competitorId);
      expect((await db.getCompetitorForRun("run-s"))?.scope).toEqual(scope);
      expect((await db.getCompetitorForRun("run-old"))?.scope).toBeNull();
    });

    it("knows which signals are switched on", async () => {
      await admin.query("update public.signal_configs set enabled = signal_type = 'promo_discount' where competitor_id = $1", [competitorId]);
      await db.recordScrapeRun("run-on", competitorId);
      expect(await db.getCompetitorForRun("run-on")).toMatchObject({ requestedSignals: null, enabledSignals: ["promo_discount"] });
    });

    it("reads back what the comparison needs", async () => {
      await save({ baseline: [product("tee", { last_discount_pct: 33.3 })] });
      const [saved] = await db.getBaseline(competitorId);
      expect(Number(saved.last_discount_pct)).toBe(33.3);
      expect(saved.scope_version).toBe(1);
      expect(new Date(saved.published_at as string).toISOString()).toBe("2026-12-22T14:35:27.000Z");
    });

    it("does not let a late run under an earlier choice pull a product out of the current one", async () => {
      await save({ baseline: [product("tee", { scope_version: 2 })] });
      await save({ baseline: [product("tee", { scope_version: 1 }), product("mug", { scope_version: null })] });
      expect(await tracked(2)).toEqual(["tee"]);
      expect(await tracked(1)).toEqual([]);
    });

    it("takes a removed product out of the monitored set but keeps its last price", async () => {
      await save({ baseline: [product("tee"), product("mug")] });
      await save({ removed: { scopeVersion: 1, handles: ["mug"] } });
      expect(await tracked(1)).toEqual(["tee"]);
      expect(await db.getBaseline(competitorId)).toHaveLength(2);
    });

    it("keeps every reading with its sizes and brand, once per run, and saves 500 products at once", async () => {
      const observed = Array.from({ length: 500 }, (_, i): ObservationRow => ({
        competitor_id: competitorId,
        run_id: "run-1",
        product_handle: `p${i}`,
        product_title: `P${i}`,
        currency: "USD",
        price_min: 20,
        price_max: 25,
        compare_at_price: null,
        discount_pct: null,
        in_stock: true,
        units_left: 12,
        variants: [{ id: "67870953013303", title: "S", sku: "X", price: 20, compare_at: null, available: false, options: { Size: "S" } }],
        published_at: null,
        product_type: "Coffee",
      }));
      const baseline = observed.map((o) => product(o.product_handle));
      const history = observed.map((o) => ({
        run_id: "run-1", competitor_id: competitorId, product_handle: o.product_handle, was_new: true, previous_price: null, current_price: 20,
      }));
      await save({ baseline, baselineHistory: history, observations: observed }, "run-1");
      await save({ observations: observed }, "run-1");

      expect(await row("select count(*)::int as n, count(distinct brand_id)::int as brands from public.product_observations")).toEqual({ n: 500, brands: 1 });
      expect(await row("select count(*)::int as n from public.baseline_history where competitor_id = $1", [competitorId])).toEqual({ n: 500 });
      expect((await row<{ variants: unknown[] }>("select variants from public.product_observations where product_handle = 'p7'")).variants).toEqual(observed[7].variants);
    });
  });

  describe("what the growth rules look back on", () => {
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
    const observe = (run: string, days: number, over: { in_stock?: boolean; price?: number } = {}) =>
      admin.query(
        `insert into public.product_observations (competitor_id, run_id, product_handle, in_stock, price_min, observed_at)
         values ($1, $2, 'tee', $3, $4, $5)`,
        [competitorId, run, over.in_stock ?? true, over.price ?? 8, daysAgo(days)],
      );
    const age = (key: string, days: number) =>
      admin.query("update public.alerts set created_at = $2 where dedupe_key = $1", [key, daysAgo(days)]);

    it("saves what happened, and what it means for the owner's products", async () => {
      await persist([{ ...alertFor("sku_price_change", "ev-a"), facts: { lowered_from: "high" }, matched_product: "Mine", move_channel: "store" }]);
      expect(await row("select event, facts, matched_product, move_channel from public.alerts where dedupe_key = 'ev-a'")).toEqual({
        event: "price_cut", facts: { lowered_from: "high" }, matched_product: "Mine", move_channel: "store",
      });
      await expect(persist([{ ...alertFor("sku_price_change", "ev-b"), event: "made_up" as never }])).rejects.toThrow(/alerts_event_check/);
    });

    it("counts each time a product sold out in the last 30 days, leaving this run out", async () => {
      await observe("old-in", 40);
      await observe("old-out", 39, { in_stock: false });
      for (const [i, in_stock] of [true, false, false, true, false, true].entries()) await observe(`r${i}`, 20 - i, { in_stock });
      await observe("now", 0, { in_stock: false });
      expect([...(await db.getSellouts(competitorId, "now"))]).toEqual([["tee", 2]]);
    });

    it("reads back what earlier checks found on sale, one row a check, 90 days at most", async () => {
      const priced = (run: string, days: number, handle: string, pct: number | null) =>
        admin.query(
          `insert into public.product_observations (competitor_id, run_id, product_handle, in_stock, price_min, discount_pct, observed_at) values ($1, $2, $3, true, 8, $4, $5)`,
          [competitorId, run, handle, pct, daysAgo(days)],
        );
      await priced("s-old", 120, "mug", 40);
      for (const [handle, pct] of [["mug", 20], ["cup", 30], ["pot", 5], ["other", 50]] as const) await priced("s-1", 30, handle, pct);
      await priced("s-2", 10, "mug", null);
      await priced("s-now", 0, "mug", 25);
      const { checks, since } = await db.getSaleChecks(competitorId, "s-now", ["mug", "cup", "pot"]);
      expect(checks.map(({ discounted, pct }) => [discounted, pct])).toEqual([[2, 25], [0, null]]);
      expect(Date.parse(since!)).toBeLessThan(Date.now() - 119 * 86_400_000);
      expect(await db.getSaleChecks(competitorId, "s-now", ["never-seen"])).toEqual({ checks: [], since: null });
    });

    it("finds other competitors' new promotions in the same two days, and not this one's", async () => {
      const rival = (await row<{ id: string }>("insert into public.competitors (name, domain, url) values ('Rival','r.example','https://r.example') returning id")).id;
      const promo = (key: string, id: string, facts: object): AlertRow => ({ ...alertFor("promo_discount", key), competitor_id: id, competitor_name: key, event: "promotion", facts });
      await persist([
        promo("mine", competitorId, { categories: ["Coffee"] }),
        promo("rival-new", rival, { categories: ["Coffee"] }),
        promo("rival-old", rival, { categories: ["Coffee"] }),
        promo("rival-running", rival, { categories: ["Coffee"], already_running: true }),
        promo("rival-untyped", rival, {}),
      ]);
      await age("rival-old", 3);
      expect(await db.getRivalPromos(competitorId)).toEqual([{ competitor_name: "rival-new", categories: ["Coffee"] }]);
    });

    it("finds a price cut that has held for two weeks, once, and not one that went back up", async () => {
      await persist([alertFor("sku_price_change", "cut")]);
      expect(await db.getHeldCuts(competitorId)).toEqual([]);
      await age("cut", 15);
      await observe("later", 5);

      const [held] = await db.getHeldCuts(competitorId);
      expect(held).toMatchObject({ product_handle: "tee", previous_price: 10, current_price: 8 });

      await observe("back-up", 4, { price: 10 });
      expect(await db.getHeldCuts(competitorId)).toEqual([]);
      await admin.query("delete from public.product_observations where run_id = 'back-up'");

      await persist([{ ...alertFor("sku_price_change", `held:${held.alert_id}`), event: "price_cut_held" }]);
      expect(await db.getHeldCuts(competitorId)).toEqual([]);
    });

    it("starts the 48 hours on a first miss, keeps that time, and clears it when the product returns", async () => {
      const tee: BaselineRow = {
        competitor_id: competitorId, product_handle: "tee", product_title: "Tee", product_url: null, currency: "USD",
        last_price: 20, last_regular_price: 25, last_in_stock: true, last_sold_out_pct: 33.3, last_discount_pct: 20,
        published_at: null, scope_version: 1, last_seen_at: daysAgo(0),
      };
      const save = (over: object) => db.persistProcessedRun({ runId: "r", competitorId, alerts: [], baseline: [], baselineHistory: [], ...over });
      await save({ baseline: [tee] });
      expect((await db.getBaseline(competitorId))[0]).toMatchObject({ last_regular_price: "25", last_sold_out_pct: "33.3", missing_since: null });

      await save({ newlyMissing: ["tee"] });
      const first = (await db.getBaseline(competitorId))[0].missing_since;
      expect(first).toBeInstanceOf(Date);
      await save({ newlyMissing: ["tee"] });
      expect((await db.getBaseline(competitorId))[0].missing_since).toEqual(first);

      await save({ baseline: [tee] });
      expect((await db.getBaseline(competitorId))[0].missing_since).toBeNull();
    });
  });

  describe("competitor_compat", () => {
    it("lets the worker write and overwrite its verdict", async () => {
      await db.upsertCompetitorCompat(competitorId, { status: "warning", reasons: ["bot-protected"] });
      await db.upsertCompetitorCompat(competitorId, { status: "blocked", reasons: ["password-protected"] });

      const rows = (await admin.query("select status, reasons from public.competitor_compat where competitor_id = $1", [competitorId])).rows;
      expect(rows).toEqual([{ status: "blocked", reasons: ["password-protected"] }]);
    });

    it("keeps the measured evidence when a later check could not measure the feed", async () => {
      const evidence = { sampled: 30, pricedCount: 30, onSaleCount: 2, availabilityExposed: false };
      await db.upsertCompetitorCompat(competitorId, { status: "ok", reasons: [], evidence });
      await db.upsertCompetitorCompat(competitorId, { status: "warning", reasons: ["bot-protected"], evidence: null });

      const rows = (await admin.query("select status, evidence from public.competitor_compat where competitor_id = $1", [competitorId])).rows;
      expect(rows).toEqual([{ status: "warning", evidence }]);

      await db.upsertCompetitorCompat(competitorId, { status: "ok", reasons: [], evidence: { ...evidence, onSaleCount: 0 } });
      const updated = (await admin.query("select evidence from public.competitor_compat where competitor_id = $1", [competitorId])).rows;
      expect(updated[0].evidence.onSaleCount).toBe(0);
    });

    it("lets the operator read it but never write it", async () => {
      await db.upsertCompetitorCompat(competitorId, { status: "ok", reasons: [] });

      await asLogin(admin, await login(admin, "owner@example.com"), async () => {
        const read = await admin.query("select status from public.competitor_compat");
        expect(read.rows).toEqual([{ status: "ok" }]);

        await admin.query("savepoint attempt");
        await expect(
          admin.query("insert into public.competitor_compat (competitor_id, status) values ($1, 'ok')", [competitorId]),
        ).rejects.toThrow(/permission denied/);
        await admin.query("rollback to savepoint attempt");
        await expect(admin.query("update public.competitor_compat set status = 'blocked'")).rejects.toThrow(/permission denied/);
      });
    });
  });

  it("never writes a finished briefing directly", async () => {
    await expect(db.getPipelineDb().query("insert into public.digests (status, headline) values ('ready', 'x')")).rejects.toThrow(/permission denied/);
  });

  describe("the owner's rules", () => {
    it("come with the business profile, and the worker cannot write them", async () => {
      await admin.query("truncate public.brand_profile, public.brand_rules cascade");
      await admin.query("insert into public.brand_profile (url) values ('https://mine.example')");
      expect((await db.getBrandProfile(brandId))?.rules).toEqual([]);

      await admin.query("insert into public.brand_rules (channel, rule_text) values ('seo', 'No emojis')");
      expect((await db.getBrandProfile(brandId))?.rules).toEqual([{ channel: "seo", rule_text: "No emojis" }]);
      await expect(db.getPipelineDb().query("insert into public.brand_rules (rule_text) values ('mine now')")).rejects.toThrow(/permission denied/);
    });
  });

  describe("the Launch Blueprint", () => {
    beforeEach(() => admin.query("truncate public.blueprints, public.agent_runs, public.scrape_runs cascade"));

    const waiting = async () => (await row<{ id: string }>("insert into public.blueprints (status) values ('generating') returning id")).id;
    const observe = (runId: string, handles: string[], day: number, status = "succeeded") =>
      Promise.all([
        admin.query(
          `insert into public.scrape_runs (run_id, competitor_id, status, started_at, completed_at, collected)
           values ($1, $2, $3, $4, $4, '{"products": 1, "scope": {"mode": "whole_store", "may_have_more": false}}')`,
          [runId, competitorId, status, `2026-12-${day}T00:00:00Z`],
        ),
        ...handles.map((handle) =>
          admin.query(
            `insert into public.product_observations (competitor_id, run_id, product_handle, product_title, product_type, currency, price_min, price_max, in_stock)
             values ($1, $2, $3, $3, 'Coffee', 'USD', 12.50, 20, true)`,
            [competitorId, runId, handle],
          ),
        ),
      ]);

    it("reads each followed competitor's newest finished check, and only that", async () => {
      await observe("bp-1", ["old"], 20);
      await observe("bp-2", ["dark", "light"], 22);
      await observe("bp-3", [], 24, "failed");
      await admin.query("insert into public.competitors (name, domain, url) values ('Bolt','bolt.example','https://bolt.example')");
      await admin.query("insert into public.competitors (name, domain, url, active) values ('Paused','paused.example','https://paused.example', false)");

      const [acme, bolt, ...rest] = await db.getBlueprintRivals(brandId, 5);
      expect(rest).toEqual([]);
      expect(acme).toMatchObject({ name: "Acme", tried: true, currency: "USD", collected: { scope: { mode: "whole_store" } } });
      expect(acme.products.map((p) => p.product_handle).sort()).toEqual(["dark", "light"]);
      expect(acme.products[0]).toMatchObject({ product_type: "Coffee", price_min: 12.5, in_stock: true });
      expect(acme.checked_at?.toISOString()).toBe("2026-12-22T00:00:00.000Z");
      expect(bolt).toMatchObject({ name: "Bolt", tried: false, checked_at: null, currency: null, products: [] });
      expect(await db.getBlueprintRivals(brandId, 1)).toHaveLength(1);
    });

    it("fills in one that is waiting, once, and records what its AI call cost", async () => {
      const id = await waiting();
      expect(await db.getWaitingBlueprintBrand(id)).toBe(brandId);
      await db.recordGroupingRun(id, { model: "gemini-3.8-flash", outcome: "draft", tokens_in: 10, tokens_out: 5, cost_usd: 0.002, latency_ms: 40 });
      await db.writeBlueprintReady(id, { version: 1, rows: [] } as unknown as Parameters<typeof db.writeBlueprintReady>[1]);
      expect(await db.getWaitingBlueprintBrand(id)).toBeNull();
      expect(await row("select status, report, error, generated_at is not null as dated from public.blueprints where id = $1", [id])).toEqual({
        status: "ready", report: { version: 1, rows: [] }, error: null, dated: true,
      });
      expect(await row("select trigger_type, purpose, cost_usd::float from public.agent_runs where blueprint_id = $1", [id])).toEqual({
        trigger_type: "blueprint", purpose: "product_groups", cost_usd: 0.002,
      });
    });

    it("says why one failed, and never overwrites a finished one", async () => {
      const id = await waiting();
      await db.writeBlueprintFailure(id, "Run a check on one.");
      expect(await row("select status, error from public.blueprints where id = $1", [id])).toEqual({ status: "failed", error: "Run a check on one." });

      const spy = vi.spyOn(console, "error").mockImplementation(() => {});
      await db.writeBlueprintReady(id, { version: 1 } as unknown as Parameters<typeof db.writeBlueprintReady>[1]);
      expect(spy).toHaveBeenCalledWith(expect.stringContaining("write_blueprint_ready_matched_no_row"));
      spy.mockRestore();
      expect((await row<{ status: string }>("select status from public.blueprints where id = $1", [id])).status).toBe("failed");
    });

    it.each([
      ["ask for one", "insert into public.blueprints (status) values ('generating')", /permission denied/],
      ["write a plan", "update public.blueprints set plan = '{}'", /permission denied/],
      ["read or change past spending", "update public.agent_runs set cost_usd = 0", /permission denied/],
      ["pass a cost off as an alert's", "insert into public.agent_runs (trigger_type, model, outcome, tokens_in, tokens_out, cost_usd, latency_ms) values ('alert', 'm', 'draft', 1, 1, 0, 1)", /row-level security/],
    ])("cannot %s", async (_label, statement, error) => {
      await expect(db.getPipelineDb().query(statement)).rejects.toThrow(error);
    });
  });

  describe("digests", () => {
    beforeEach(() => admin.query("truncate public.digests cascade"));

    it("are written from unread changes at followed stores, never a first check or a removed store", async () => {
      await admin.query("truncate public.alerts cascade");
      const add = (store: string, title: string | null, event: string | null, read = false, id: string | null = null) =>
        admin.query(
          `insert into public.alerts (workflow, competitor_id, competitor_name, signal_type, severity, summary, product_title, event, is_read)
           values ('worker', $1, $2, 'sku_price_change', 'low', $3, $4, $5, $6)`,
          [id, store, `${store} ${title} ${event}`, title, event, read],
        );
      await add("Acme", "Dark roast", "price_cut", false, competitorId);
      await add("Acme", "Old roast", null); // followed again later: the link is gone, the name is not
      await add("Acme", null, null);
      await add("Acme", "Read roast", "price_cut", true, competitorId);
      await add("Acme", null, "first_check", false, competitorId);
      await add("Acme", "Baseline established for 5 products", null, false, competitorId);
      await add("Removed store", "Mug", "price_cut");

      const read = (await db.getUnreadAlertsForDigest(brandId)).map((alert) => alert.summary).sort();
      expect(read).toEqual(["Acme Dark roast price_cut", "Acme Old roast null", "Acme null null"]);
    });

    const lock = async () =>
      (await row<{ id: string }>("insert into public.digests (status) values ('generating') returning id")).id;

    it("writes a ready briefing with the model's usage, under the renamed column", async () => {
      const id = await lock();

      await db.writeDigestReady({
        digestId: id,
        headline: "Ridge cut prices 28%.",
        priorityAction: { action: "Hold", why_now: "Margin", competitor: "Ridge", related_alert_ids: ["1"] },
        patterns: [],
        quietCompetitors: ["Ekster"],
        alertIds: [1, 2],
        periodStart: new Date("2026-10-15T00:00:00Z"),
        periodEnd: new Date("2026-10-16T00:00:00Z"),
        modelUsage: { input_tokens: 1200, output_tokens: 258, thought_tokens: 1093, cached_tokens: 0 },
      });

      const digest = await row<{ status: string; headline: string; model_usage: unknown; alert_count: number }>(
        "select status, headline, model_usage, alert_count from public.digests where id = $1",
        [id],
      );
      expect(digest).toMatchObject({ status: "ready", headline: "Ridge cut prices 28%.", alert_count: 2 });
      expect(digest.model_usage).toEqual({ input_tokens: 1200, output_tokens: 258, thought_tokens: 1093, cached_tokens: 0 });
    });

    it("records a failure, and the old column name is really gone", async () => {
      const id = await lock();
      await db.writeDigestFailure(id, "GEMINI_API_KEY is not set");

      expect(await row("select status, error from public.digests where id = $1", [id])).toEqual({
        status: "failed",
        error: "GEMINI_API_KEY is not set",
      });
      await expect(admin.query("select claude_usage from public.digests")).rejects.toThrow(/does not exist/);
    });

    it("says so loudly when there is no generating row to fill in", async () => {
      const spy = vi.spyOn(console, "error").mockImplementation(() => {});

      await db.writeDigestFailure("00000000-0000-0000-0000-000000000000", "x");

      expect(spy).toHaveBeenCalledWith(expect.stringContaining("write_digest_failure_matched_no_row"));
      spy.mockRestore();
    });
  });
});
