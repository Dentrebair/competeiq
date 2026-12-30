import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { AlertRow } from "@/lib/pipeline/signal-evaluation";

import { asLogin, login, type Sql } from "./logins";

/**
 * Two brands on one database, each trying to reach the other (npm run test:queue).
 *
 * Both follow the same store, so nothing here passes just because their data differs. The
 * tables are listed by the database, not by hand: a table added later without a rule, or
 * without a row in `SEED`, fails the first test.
 */

const WORKER_URL = process.env.QUEUE_TEST_WORKER_URL ?? "";
const ADMIN_URL = process.env.QUEUE_TEST_ADMIN_URL ?? "";
const SUPABASE = path.join(import.meta.dirname, "../../supabase");
const migration = (name: string) => readFileSync(path.join(SUPABASE, name), "utf8");

type Ids = Record<"brand" | "user" | "competitor" | "alert" | "digest" | "blueprint" | "conversation" | "trace" | "run", string>;

/** One row in every table a login can read. `$1` is the brand; the rest are looked up from it. */
const COMPETITOR = "(select id from public.competitors where brand_id = $1)";
const ALERT = "(select id from public.alerts where brand_id = $1)";
const SEED: [table: string, statement: string][] = [
  ["competitors", "insert into public.competitors (brand_id, name, domain, url) values ($1, 'Rival', 'rival.example', 'https://rival.example')"],
  ["signal_configs", `insert into public.signal_configs (competitor_id, signal_type, frequency_hours) values (${COMPETITOR}, 'sku_price_change', 24)`],
  ["scrape_runs", `insert into public.scrape_runs (run_id, competitor_id, status, started_at, completed_at) values ('run-' || $1::uuid::text, ${COMPETITOR}, 'succeeded', now() - interval '20 seconds', now())`],
  ["competitor_compat", `insert into public.competitor_compat (competitor_id, status) values (${COMPETITOR}, 'ok')`],
  ["alerts", `insert into public.alerts (brand_id, workflow, competitor_id, competitor_name, signal_type, severity, summary, event, facts) values ($1, 'worker', ${COMPETITOR}, 'Rival', 'promo_discount', 'high', 's', 'promotion', '{"categories": ["Coffee"]}')`],
  ["alert_analyses", `insert into public.alert_analyses (alert_id, deeper_impact) values (${ALERT}, 'secret')`],
  ["recommendation_feedback", `insert into public.recommendation_feedback (alert_id, verdict) values (${ALERT}, 'useful')`],
  ["option_feedback", `insert into public.option_feedback (alert_id, approach, choice) values (${ALERT}, 'Hold', 'chosen')`],
  ["digests", "insert into public.digests (brand_id, status, headline, generated_at, period_end) values ($1, 'ready', 'secret', now() - interval '1 hour', now() - interval '1 hour')"],
  ["competitor_suggestions", "insert into public.competitor_suggestions (brand_id, domain, name, url) values ($1, 'idea.example', 'Idea', 'https://idea.example')"],
  ["brand_profile", "insert into public.brand_profile (brand_id, url, name) values ($1, 'https://mine.example', 'Store of ' || $1::uuid::text)"],
  ["brand_rules", "insert into public.brand_rules (brand_id, rule_text) values ($1, 'Rule of ' || $1::uuid::text)"],
  ["blueprints", "insert into public.blueprints (brand_id, status, report) values ($1, 'ready', '{}')"],
  ["conversations", `insert into public.conversations (brand_id, alert_id, title) values ($1, ${ALERT}, 'secret')`],
  ["messages", "insert into public.messages (conversation_id, role, content) values ((select id from public.conversations where brand_id = $1), 'user', 'secret')"],
  ["agent_runs", `insert into public.agent_runs (brand_id, trigger_type, alert_id, channel, model, outcome, cost_usd) values ($1, 'alert', ${ALERT}, 'seo', 'm', 'draft', 0.02)`],
  ["channel_drafts", `insert into public.channel_drafts (brand_id, trace_id, alert_id, channel, draft, feedback) values ($1, (select trace_id from public.agent_runs where brand_id = $1), ${ALERT}, 'seo', '{}', 'implemented')`],
  ["agent_cache", "insert into public.agent_cache (brand_id, key, value, expires_at) values ($1, 'page', 'secret', now() + interval '1 day')"],
  ["usage_log", "insert into public.usage_log (brand_id, kind, purpose, cost_usd) values ($1, 'ai', 'chat', 0.5)"],
  ["brand_delivery", "insert into public.brand_delivery (brand_id, email, email_on, slack_webhook) values ($1, 'owner@mine.example', true, 'https://hooks.slack.com/services/T1/B1/secret')"],
  ["deliveries", `insert into public.deliveries (brand_id, channel, kind, alert_id, dedupe_key, status) values ($1, 'email', 'alert', ${ALERT}, 'alert:1', 'sent')`],
  ["alert_follow_ups", `insert into public.alert_follow_ups (brand_id, alert_id, first_action) values ($1, ${ALERT}, 'copy_draft')`],
  ["review_briefs", `insert into public.review_briefs (brand_id, competitor_id, status, brief) values ($1, ${COMPETITOR}, 'ready', '{}')`],
];

describe.skipIf(!WORKER_URL || !ADMIN_URL)("one brand cannot reach another", () => {
  let admin: Client;
  let db: typeof import("@/worker/db");
  let a: Ids;
  let b: Ids;

  const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await admin.query(sql, params)).rows[0] as T;
  const as = (who: Ids | string, fn: (sql: Sql) => Promise<void>) => asLogin(admin, typeof who === "string" ? who : who.user, fn);
  const setMode = (mode: string) => admin.query("update public.pipeline_state set mode = $1", [mode]);
  /** Whether a row belongs to this brand, by whichever id it carries. */
  const belongsTo = (who: Ids, row: Record<string, unknown>, table: string) =>
    table === "competitors" || "brand_id" in row
      ? row.brand_id === who.brand
      : "competitor_id" in row
        ? row.competitor_id === who.competitor
        : "alert_id" in row
          ? String(row.alert_id) === who.alert
          : row.conversation_id === who.conversation;
  /** Every column of a table a login may read. One it may not, such as a Slack address, fails a plain "*". */
  const readable = async (table: string) =>
    (await one<{ columns: string }>(
      `select string_agg(quote_ident(attname), ', ') as columns from pg_attribute
        where attrelid = ('public.' || $1)::regclass and attnum > 0 and not attisdropped and has_column_privilege('authenticated', attrelid, attnum, 'SELECT')`,
      [table],
    )).columns;
  const clear = () =>
    admin.query("truncate public.competitors, public.alerts, public.digests, public.competitor_suggestions, public.brand_profile, public.brand_rules, public.blueprints, public.agent_runs, public.agent_cache, public.conversations, public.usage_log, public.brand_delivery, public.deliveries cascade");

  async function seed(brand: string, user: string): Promise<Ids> {
    for (const [, statement] of SEED) await admin.query(statement, [brand]);
    const id = async (table: string, column = "id") => String((await one<{ id: string }>(`select ${column} as id from public.${table} where brand_id = $1`, [brand])).id);
    return {
      brand, user, run: `run-${brand}`,
      competitor: await id("competitors"), alert: await id("alerts"), digest: await id("digests"),
      blueprint: await id("blueprints"), conversation: await id("conversations"), trace: await id("agent_runs", "trace_id"),
    };
  }

  beforeAll(async () => {
    process.env.PIPELINE_WORKER_DATABASE_URL = WORKER_URL;
    db = await import("@/worker/db");
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
  });

  let brandA: string;
  let brandB: string;
  beforeEach(async () => {
    await clear();
    await setMode("paused");
    brandA = (await one<{ id: string }>("select id from public.brands order by created_at, id limit 1")).id;
    brandB = ((await one<{ id: string }>("select id from public.brands where name = 'Second'")) ?? (await one<{ id: string }>("insert into public.brands (name) values ('Second') returning id"))).id;
    await admin.query("update public.brands set active = true, max_competitors = 2, max_checks_per_day = 4, max_ai_usd_per_day = 3");
    a = await seed(brandA, await login(admin, "a@example.com", brandA));
    b = await seed(brandB, await login(admin, "b@example.com", brandB));
  });

  // The other files in this folder expect one brand.
  afterAll(async () => {
    await clear();
    await setMode("paused");
    await admin.query("delete from auth.users");
    await admin.query("delete from public.brands where name <> (select name from public.brands order by created_at, id limit 1)");
    await admin.end();
    await db.getPipelineDb().end();
  });

  describe("what a login can read", () => {
    it("is tested for every table a login can read at all", async () => {
      const { rows } = await admin.query(
        `select relname from pg_class where relnamespace = 'public'::regnamespace and relkind = 'r'
           and has_any_column_privilege('authenticated', oid, 'SELECT') and relname not in ('pipeline_state', 'brands')`,
      );
      expect(rows.map((r) => r.relname).sort()).toEqual(SEED.map(([table]) => table).sort());
    });

    it.each(SEED.map(([table]) => table))("is its own rows only: %s", async (table) => {
      expect((await one<{ n: number }>(`select count(*)::int as n from public.${table}`)).n).toBe(2);
      const columns = await readable(table);
      for (const who of [a, b]) {
        await as(who, async (sql) => {
          const { rows } = await sql(`select ${columns} from public.${table}`);
          expect(rows).toHaveLength(1);
          expect(belongsTo(who, rows[0], table)).toBe(true);
        });
      }
    });

    it("is one brand, with its own limits, and never who else is on the app", async () => {
      await as(b, async (sql) => {
        expect((await sql("select id, name, max_competitors from public.brands")).rows).toEqual([{ id: b.brand, name: "Second", max_competitors: 2 }]);
        await expect(sql("select * from public.brand_members")).rejects.toThrow(/permission denied/);
      });
    });

    it("is nothing at all for a login with no brand, or one whose pilot has ended", async () => {
      const stranger = await login(admin, "stranger@example.com", null);
      await admin.query("update public.brands set active = false where id = $1", [b.brand]);
      for (const who of [stranger, b.user]) {
        await as(who, async (sql) => {
          for (const [table] of [...SEED, ["brands"]]) expect((await sql(`select 1 from public.${table}`)).rows, table).toEqual([]);
          expect((await sql("select public.claim_check() as ok")).rows[0].ok).toBe(false);
          await expect(sql("insert into public.competitors (name, domain, url) values ('X', 'x.example', 'https://x.example')")).rejects.toThrow(/null value|row-level security/);
        });
      }
    });
  });

  describe("what a login can change", () => {
    it("is never another brand's row, even when it knows the id", async () => {
      const attempts: [string, unknown[]][] = [
        ["update public.competitors set active = false, auto_check = true, scope_limit = 500 where id = $1", [b.competitor]],
        ["delete from public.competitors where id = $1", [b.competitor]],
        ["update public.signal_configs set enabled = false where competitor_id = $1", [b.competitor]],
        ["update public.alerts set is_read = true where id = $1", [b.alert]],
        ["update public.alert_analyses set deeper_impact = 'x' where alert_id = $1", [b.alert]],
        ["update public.recommendation_feedback set verdict = 'not_useful' where alert_id = $1", [b.alert]],
        ["update public.option_feedback set choice = 'rejected' where alert_id = $1", [b.alert]],
        ["update public.competitor_suggestions set status = 'dismissed' where brand_id = $1", [b.brand]],
        ["delete from public.competitor_suggestions where brand_id = $1", [b.brand]],
        ["update public.brand_profile set name = 'x' where brand_id = $1", [b.brand]],
        ["delete from public.brand_rules where brand_id = $1", [b.brand]],
        ["update public.blueprints set plan = '{}' where id = $1", [b.blueprint]],
        ["update public.channel_drafts set feedback = 'not_relevant' where alert_id = $1", [b.alert]],
        ["delete from public.agent_cache where brand_id = $1", [b.brand]],
        ["update public.conversations set title = 'x' where id = $1", [b.conversation]],
        ["delete from public.conversations where id = $1", [b.conversation]],
        ["delete from public.messages where conversation_id = $1", [b.conversation]],
        ["update public.brand_delivery set email_on = false, slack_webhook = null where brand_id = $1", [b.brand]],
        ["update public.alert_follow_ups set draft_id = null where alert_id = $1", [b.alert]],
      ];
      await as(a, async (sql) => {
        for (const [statement, params] of attempts) expect((await sql(statement, params)).rowCount, statement).toBe(0);
      });
      // The same statements do work on your own, so the zeros above mean something.
      const own: Record<string, string> = { [b.competitor]: a.competitor, [b.alert]: a.alert, [b.brand]: a.brand, [b.blueprint]: a.blueprint, [b.conversation]: a.conversation };
      for (const [statement, params] of attempts) {
        await as(a, async (sql) => expect((await sql(statement, params.map((p) => own[p as string]))).rowCount, statement).toBe(1));
      }
    });

    it.each<[string, (other: Ids) => [string, unknown[]]]>([
      ["a signal on their competitor", (o) => ["insert into public.signal_configs (competitor_id, signal_type, frequency_hours) values ($1, 'catalog_change', 24)", [o.competitor]]],
      ["an analysis of their alert", (o) => ["insert into public.alert_analyses (alert_id, deeper_impact) values ($1, 'x') on conflict (alert_id) do update set deeper_impact = excluded.deeper_impact", [o.alert]]],
      ["a verdict on their alert", (o) => ["insert into public.recommendation_feedback (alert_id, verdict) values ($1, 'useful') on conflict (alert_id) do update set verdict = excluded.verdict", [o.alert]]],
      ["a choice on their alert", (o) => ["insert into public.option_feedback (alert_id, approach, choice) values ($1, 'Other', 'chosen')", [o.alert]]],
      ["a chat about their alert", (o) => ["insert into public.conversations (alert_id, title) values ($1, 'x')", [o.alert]]],
      ["a chat about their briefing", (o) => ["insert into public.conversations (digest_id, title) values ($1, 'x')", [o.digest]]],
      ["a chat about their Blueprint", (o) => ["insert into public.conversations (blueprint_id, title) values ($1, 'x')", [o.blueprint]]],
      ["a message in their chat", (o) => ["insert into public.messages (conversation_id, role, content) values ($1, 'user', 'x')", [o.conversation]]],
      ["an attempt on their alert", (o) => ["insert into public.agent_runs (trigger_type, alert_id, model, outcome) values ('alert', $1, 'm', 'draft')", [o.alert]]],
      ["a draft for their alert", (o) => ["insert into public.channel_drafts (trace_id, alert_id, channel, draft) values ($2, $1, 'seo', '{}')", [o.alert, a.trace]]],
      ["an action on their alert", (o) => ["insert into public.alert_follow_ups (alert_id, first_action) values ($1, 'copy_draft')", [o.alert]]],
      ["a draft for their Blueprint", (o) => ["insert into public.channel_drafts (trace_id, blueprint_id, channel, draft) values ($2, $1, 'seo', '{}')", [o.blueprint, a.trace]]],
    ])("cannot add %s", async (_label, build) => {
      const [statement, params] = build(b);
      await as(a, async (sql) => expect(sql(statement, params)).rejects.toThrow(/row-level security/));
    });

    it.each([
      ["join another brand", "insert into public.brand_members (user_id, brand_id) select auth.uid(), id from public.brands"],
      ["raise its own limits", "update public.brands set max_competitors = 50, max_ai_usd_per_day = 100"],
      ["file a row under another brand", "insert into public.competitors (brand_id, name, domain, url) values (gen_random_uuid(), 'X', 'x.example', 'https://x.example')"],
      ["wipe what it spent", "delete from public.usage_log"],
      ["hand back a used check", "insert into public.usage_log (kind) values ('check_started')"],
      ["add a brand", "select public.add_pilot_brand('X', 'a@example.com')"],
      ["read the pilot report", "select * from public.pilot_report()"],
      ["read which alerts others acted on", "select * from public.pilot_action_report()"],
      ["read a Slack address back, even its own", "select slack_webhook from public.brand_delivery"],
      ["choose where emails go", "update public.brand_delivery set email = 'someone@else.example'"],
      ["say a message was sent", "insert into public.deliveries (channel, kind, dedupe_key) values ('email', 'alert', 'x')"],
      ["read the ads found for anyone", "select * from public.ad_checks"],
      ["take a paid ad check", "select * from public.claim_ad_check(gen_random_uuid())"],
      ["switch on its own paid extras", "update public.brands set max_ad_checks_per_month = 500, max_review_briefs_per_month = 100, show_stock_counts = true"],
      ["write a review brief", "insert into public.review_briefs (competitor_id, status) values (gen_random_uuid(), 'ready')"],
    ])("cannot %s", async (_label, statement) => {
      await as(a, async (sql) => expect(sql(statement)).rejects.toThrow(/permission denied|row-level security/));
    });

    it("leaves another brand's unfinished work running when it clears its own", async () => {
      for (const { brand } of [a, b]) {
        await admin.query("insert into public.digests (brand_id, status, requested_at) values ($1, 'generating', now() - interval '1 minute')", [brand]);
        await admin.query("insert into public.blueprints (brand_id, status, requested_at) values ($1, 'generating', now() - interval '1 minute')", [brand]);
      }
      await as(a, async (sql) => {
        expect((await sql("select public.reap_stale_digests(max_age => '0 seconds') as n")).rows[0].n).toBe(1);
        expect((await sql("select public.reap_stale_blueprints(max_age => '0 seconds') as n")).rows[0].n).toBe(1);
      });
    });
  });

  it("cannot ask for a review brief on another brand's competitor", async () => {
    await admin.query("update public.brands set max_review_briefs_per_month = 5");
    await as(a, async (sql) => {
      expect((await sql("select outcome from public.request_review_brief($1)", [b.competitor])).rows).toEqual([{ outcome: "unknown" }]);
      expect((await sql("select outcome from public.request_review_brief($1)", [a.competitor])).rows).toEqual([{ outcome: "saved" }]);
    });
    await admin.query("update public.brands set max_review_briefs_per_month = 0");
  });

  describe("limits", () => {
    const beta = "insert into public.competitors (name, domain, url) values ($1, $2, 'https://x.example')";

    it("let two brands follow the same store, and one brand only once", async () => {
      await as(b, async (sql) => {
        await expect(sql(beta, ["Rival again", "rival.example"])).rejects.toMatchObject({ code: "23505" });
      });
    });

    it("hold each brand to its own number of competitors once the pipeline is live", async () => {
      await admin.query("update public.brands set max_competitors = 3 where id = $1", [b.brand]);
      await as(a, async (sql) => {
        await sql(beta, ["Two", "two.example"]);
        await sql(beta, ["Three", "three.example"]); // Paused, so testing is not held back.
      });
      await setMode("live");
      await as(a, async (sql) => {
        await sql(beta, ["Two", "two.example"]);
        await expect(sql(beta, ["Three", "three.example"])).rejects.toThrow(/competitor_limit_reached/);
      });
      await as(b, async (sql) => {
        await sql(beta, ["Two", "two.example"]);
        await sql(beta, ["Three", "three.example"]);
        await expect(sql(beta, ["Four", "four.example"])).rejects.toThrow(/competitor_limit_reached/);
      });
    });

    it("give out each day's checks once, even to two clicks at the same moment", async () => {
      await admin.query("update public.brands set max_checks_per_day = 1 where id = $1", [a.brand]);
      const claim = async (user: string) => {
        const client = new Client({ connectionString: ADMIN_URL });
        await client.connect();
        try {
          await client.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: user })]);
          await client.query("set role authenticated");
          return (await client.query("select public.claim_check() as ok")).rows[0].ok as boolean;
        } finally {
          await client.end();
        }
      };
      expect((await Promise.all([claim(a.user), claim(a.user), claim(a.user)])).filter(Boolean)).toHaveLength(1);
      expect(await claim(b.user)).toBe(true);
      // Yesterday's do not count.
      await admin.query("update public.usage_log set created_at = now() - interval '1 day' where kind = 'check_started'");
      expect(await claim(a.user)).toBe(true);
    });

    it("count a brand's own AI spending today, drafts included and automatic summaries not", async () => {
      await admin.query("insert into public.usage_log (brand_id, kind, purpose, cost_usd) values ($1, 'ai', 'alert_summary', 9), ($1, 'ai', 'briefing', 0.25), ($2, 'ai', 'chat', 7)", [a.brand, b.brand]);
      await admin.query("insert into public.usage_log (brand_id, kind, purpose, cost_usd, created_at) values ($1, 'ai', 'chat', 5, now() - interval '1 day')", [a.brand]);
      await as(a, async (sql) => expect(Number((await sql("select public.ai_spent_today() as usd")).rows[0].usd)).toBeCloseTo(0.77));
      await as(a, async (sql) => {
        await sql("insert into public.usage_log (kind, purpose, model, tokens_in, tokens_out, cost_usd) values ('ai', 'chat', 'm', 10, 20, 0.1)");
        await expect(sql("insert into public.usage_log (kind, purpose, cost_usd) values ('ai', 'chat', -5)")).rejects.toThrow(/check constraint/);
      });
    });
  });

  describe("the worker", () => {
    const names = (rows: { brand_id: string }[]) => rows.map((r) => r.brand_id).sort();

    it("reads one brand at a time", async () => {
      await admin.query("update public.alerts set competitor_name = 'Of B' where brand_id = $1", [b.brand]);
      await admin.query("update public.competitors set name = 'Of B' where brand_id = $1", [b.brand]);
      await admin.query("update public.digests set period_end = '2026-06-01' where brand_id = $1", [b.brand]);

      expect((await db.getUnreadAlertsForDigest(a.brand)).map((r) => r.competitor_name)).toEqual(["Rival"]);
      expect(await db.getActiveCompetitorNames(a.brand)).toEqual(["Rival"]);
      expect(await db.getActiveCompetitorNames(b.brand)).toEqual(["Of B"]);
      expect(await db.getBrandProfile(b.brand)).toMatchObject({ name: `Store of ${b.brand}`, rules: [{ rule_text: `Rule of ${b.brand}` }] });
      expect((await db.getLastReadyDigestPeriodEnd(b.brand))?.getUTCFullYear()).toBe(2026);
      expect((await db.getLastReadyDigestPeriodEnd(a.brand))?.getTime()).toBeGreaterThan(Date.now() - 7_200_000);
      expect((await db.getBlueprintRivals(b.brand, 5)).map((r) => r.id)).toEqual([b.competitor]);
      expect(await db.getCompetitorForRun(b.run)).toMatchObject({ id: b.competitor, brandId: b.brand });
    });

    it("does not let one brand's rivals raise another's alerts", async () => {
      expect(await db.getRivalPromos(a.competitor)).toEqual([]);
      const second = await one<{ id: string }>("insert into public.competitors (brand_id, name, domain, url) values ($1, 'Two', 'two.example', 'https://two.example') returning id", [a.brand]);
      expect(await db.getRivalPromos(second.id)).toHaveLength(1);
    });

    it("files what it writes under the competitor's brand", async () => {
      const alert = {
        competitor_id: b.competitor, competitor_name: "Rival", signal_type: "sku_price_change", severity: "high", summary: "s", impact: null, recommended_action: "a",
        product_title: "Tee", product_handle: "tee", product_url: null, currency: "USD", previous_price: 10, current_price: 8, delta_pct: -20, ai_available: true,
        dedupe_key: "b-1", event: "price_cut", facts: {}, matched_product: null, move_channel: null,
      } as unknown as AlertRow;
      const observed = {
        competitor_id: b.competitor, run_id: "r-new", product_handle: "tee", product_title: "Tee", currency: "USD", price_min: 8, price_max: 8,
        compare_at_price: null, discount_pct: null, in_stock: true, variants: [], published_at: null, product_type: "Shirts",
      } as never;
      await db.persistProcessedRun({ runId: "r-new", competitorId: b.competitor, alerts: [alert], baseline: [], baselineHistory: [], observations: [observed] });
      expect((await one("select brand_id from public.alerts where dedupe_key = 'b-1'")).brand_id).toBe(b.brand);
      expect((await one("select brand_id from public.product_observations where run_id = 'r-new'")).brand_id).toBe(b.brand);

      await db.recordGroupingRun(b.blueprint, { model: "m", outcome: "draft", tokens_in: 1, tokens_out: 1, cost_usd: 0.01, latency_ms: 1 });
      expect((await one("select brand_id from public.agent_runs where purpose = 'product_groups'")).brand_id).toBe(b.brand);
    });

    it("refuses to guess a brand when it is not told one", async () => {
      await expect(db.getPipelineDb().query("insert into public.digests (status) values ('generating')")).rejects.toThrow(/null value in column "brand_id"/);
    });

    it("writes a briefing for each brand that has news, without one holding up the other", async () => {
      await admin.query("update public.competitors set auto_check = true");
      expect(names(await db.getBriefingNews())).toEqual([a.brand, b.brand].sort());

      const [first, second] = [await db.takeDigestLock(a.brand), await db.takeDigestLock(b.brand)];
      expect(first && second && first !== second).toBe(true);
      expect(await db.takeDigestLock(a.brand)).toBeNull();
      expect(await db.getDigestLock(second!)).toEqual({ id: second, brand_id: b.brand });

      await admin.query("update public.brands set active = false where id = $1", [b.brand]);
      expect(names(await db.getBriefingNews())).toEqual([a.brand]);
    });

    it("stops checking for a brand whose pilot has ended", async () => {
      expect(await db.getScrapeTarget(b.competitor)).not.toBeNull();
      await admin.query("update public.brands set active = false where id = $1", [b.brand]);
      expect(await db.getScrapeTarget(b.competitor)).toBeNull();
      expect(await db.getScrapeTarget(a.competitor)).not.toBeNull();
    });

    it("records what a check cost once, and keeps it when the competitor is deleted", async () => {
      await db.recordCheckCost(b.run, 0.012);
      await db.recordCheckCost(b.run, 0.012);
      await db.recordWorkerAiUse(b.brand, { purpose: "alert_summary", model: "m", tokens_in: 1, tokens_out: 2, cost_usd: 0.003 });
      await admin.query("delete from public.competitors where id = $1", [b.competitor]);
      const { rows } = await admin.query("select kind, purpose, cost_usd::float as usd from public.usage_log where brand_id = $1 and purpose is distinct from 'chat' order by kind", [b.brand]);
      expect(rows).toEqual([{ kind: "ai", purpose: "alert_summary", usd: 0.003 }, { kind: "check_cost", purpose: null, usd: 0.012 }]);
    });
  });

  describe("running the pilot", () => {
    it("adds a brand for a login, a second login to the same brand, and nothing by mistake", async () => {
      await login(admin, "new@example.com", null);
      await login(admin, "partner@example.com", null);
      const brand = (await one<{ id: string }>("select public.add_pilot_brand('Bean There', ' New@Example.com ', 4) as id")).id;
      expect(await one("select name, max_competitors, active from public.brands where id = $1", [brand])).toEqual({ name: "Bean There", max_competitors: 4, active: true });
      expect((await one<{ id: string }>("select public.add_pilot_brand('bean there', 'partner@example.com') as id")).id).toBe(brand);

      await expect(admin.query("select public.add_pilot_brand('Other', 'new@example.com')")).rejects.toThrow(/already belongs to a brand/);
      await expect(admin.query("select public.add_pilot_brand('Other', 'nobody@example.com')")).rejects.toThrow(/There is no login for/);
      await expect(admin.query("select public.add_pilot_brand(' ', 'partner@example.com')")).rejects.toThrow(/Give the brand a name/);
      expect((await one<{ n: number }>("select count(*)::int as n from public.brands where name = 'Other'")).n).toBe(0);
      await admin.query("delete from auth.users where email in ('new@example.com', 'partner@example.com')");
      await admin.query("delete from public.brands where id = $1", [brand]);
    });

    it("reports each brand's checks, costs and answers", async () => {
      await db.recordCheckCost(b.run, 0.012);
      const { rows } = await admin.query("select * from public.pilot_report()");
      expect(rows).toHaveLength(2);
      const second = rows.find((r) => r.brand === "Second");
      expect(second).toMatchObject({
        active: true, competitors: "1", checks_ok: "1", checks_failed: "0", alerts: "1", drafts: "1", used: "1", got_results: "0", not_relevant: "0", useful_alerts: "1", unhelpful_alerts: "0",
      });
      expect(Number(second.check_cost_usd)).toBeCloseTo(0.012);
      expect(Number(second.ai_cost_usd)).toBeCloseTo(0.52);
      expect(Number(second.median_check_seconds)).toBeCloseTo(20, 0);
    });

    it("stays separate when older files are run again, and running them all again moves nobody", async () => {
      const members = "select user_id, brand_id from public.brand_members order by user_id";
      const before = (await admin.query(members)).rows;
      for (const file of ["01-app-layer.sql", "02-signal-configs.sql", "05-intelligence-layer.sql", "14-verify-fix-competitor-suggestions-grants.sql", "30-monitoring-scope.sql", "34-channel-drafts.sql", "35-launch-blueprints.sql"]) {
        await admin.query(migration(file));
      }
      const columns: Record<string, string> = {};
      for (const [table] of SEED) columns[table] = await readable(table);
      await as(a, async (sql) => {
        for (const [table] of SEED) {
          const { rows } = await sql(`select ${columns[table]} from public.${table}`);
          expect(rows.length, table).toBeGreaterThan(0);
          expect(rows.every((row) => belongsTo(a, row, table)), table).toBe(true);
        }
      });

      await login(admin, "unlinked@example.com", null);
      // In order, as the files say to. It also gives back the permissions the loop above took.
      let result: unknown;
      for (const file of readdirSync(SUPABASE).filter((name) => /^\d{2}-.*\.sql$/.test(name)).sort()) result = await admin.query(migration(file));
      const checks = (result as { rows: unknown[] }[]).at(-1)!.rows as { check_name: string; ok: boolean }[];
      expect(checks.length).toBeGreaterThan(5);
      expect(checks.filter((check) => !check.ok)).toEqual([]);
      expect((await admin.query(members)).rows).toEqual(before);
    });
  });
});
