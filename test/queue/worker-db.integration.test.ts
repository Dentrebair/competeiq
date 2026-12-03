import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AlertRow } from "@/lib/pipeline/signal-evaluation";
import { SIGNAL_TYPES } from "@/lib/signals";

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

  const row = async <T>(sql: string, params: unknown[] = []) => (await admin.query(sql, params)).rows[0] as T;

  const alertFor = (signal: string, key: string, impact_score: number | null = null): AlertRow & { impact_score: number | null } => ({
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
    impact_score,
  });

  const persist = (alerts: AlertRow[], runId = "run-x") =>
    db.persistProcessedRun({ runId, competitorId, alerts, baseline: [], baselineHistory: [] });

  beforeAll(async () => {
    process.env.PIPELINE_WORKER_DATABASE_URL = WORKER_URL;
    db = await import("@/worker/db");
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
  });

  afterAll(async () => {
    await db.getPipelineDb().end();
    await admin?.end();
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

  describe("alert impact score", () => {
    it("stores the score, null when absent, and refuses one outside 0 to 100", async () => {
      await persist([alertFor("sku_price_change", "score-a", 72), alertFor("catalog_change", "score-b")]);
      const rows = (await admin.query("select dedupe_key, impact_score from public.alerts where dedupe_key like 'score-%' order by dedupe_key")).rows;
      expect(rows).toEqual([
        { dedupe_key: "score-a", impact_score: 72 },
        { dedupe_key: "score-b", impact_score: null },
      ]);
      await expect(persist([alertFor("promo_discount", "score-c", 140)])).rejects.toThrow(/alerts_impact_score_check/);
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

      await admin.query("begin");
      try {
        await admin.query("set local role authenticated");
        const read = await admin.query("select status from public.competitor_compat");
        expect(read.rows).toEqual([{ status: "ok" }]);

        await admin.query("savepoint attempt");
        await expect(
          admin.query("insert into public.competitor_compat (competitor_id, status) values ($1, 'ok')", [competitorId]),
        ).rejects.toThrow(/permission denied/);
        await admin.query("rollback to savepoint attempt");
        await expect(admin.query("update public.competitor_compat set status = 'blocked'")).rejects.toThrow(/permission denied/);
      } finally {
        await admin.query("rollback");
      }
    });
  });

  describe("digests", () => {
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
