import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SIGNAL_TYPES } from "@/lib/signals";

import { asLogin, login, type Sql } from "./logins";

/**
 * Every write the app makes as the signed-in operator, run as the `authenticated`
 * role against the schema every migration builds (npm run test:queue).
 *
 * Each statement is the shape supabase-js sends, not an approximation: an upsert
 * becomes `ON CONFLICT … DO UPDATE SET <every column, conflict key included>`, which
 * needs UPDATE on the conflict key too. That is the case that bit — analysis could
 * be generated and then not saved, "permission denied for table alert_analyses",
 * because the grant left out `alert_id`. A mocked database cannot see any of this.
 */

const ADMIN_URL = process.env.QUEUE_TEST_ADMIN_URL ?? "";

describe.skipIf(!ADMIN_URL)("operator writes", () => {
  let admin: Client;
  let competitorId: string;

  /** Run statements as the brand's owner, then roll everything back. */
  const asOperator = async (fn: (sql: Sql) => Promise<void>) => asLogin(admin, await login(admin, "owner@example.com"), fn);

  beforeAll(async () => {
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
  });

  afterAll(async () => {
    await admin?.end();
  });

  beforeEach(async () => {
    await admin.query("truncate public.competitors, public.alerts, public.digests, public.competitor_suggestions, public.brand_profile, public.brand_rules, public.blueprints, public.agent_runs cascade");
    competitorId = (
      await admin.query("insert into public.competitors (name, domain, url) values ('Acme','acme.example','https://acme.example') returning id")
    ).rows[0].id;
    await admin.query(
      `insert into public.alerts (id, workflow, competitor_id, competitor_name, signal_type, severity, summary, recommended_action, ai_available, dedupe_key)
       values (7, 'worker', $1, 'Acme', 'sku_price_change', 'high', 's', 'a', true, 'k1')`,
      [competitorId],
    );
  });

  describe("competitors", () => {
    it("adds a competitor with its signal rows, pauses it, changes a signal, and deletes it", async () => {
      await asOperator(async (sql) => {
        const added = await sql("insert into public.competitors (name, domain, url) values ('Beta','beta.example','https://beta.example') returning id");
        const id = added.rows[0].id;

        for (const signal of SIGNAL_TYPES) {
          await sql(
            "insert into public.signal_configs (competitor_id, signal_type, frequency_hours, enabled) values ($1,$2,24,$3)",
            [id, signal, true],
          );
        }
        await sql("update public.signal_configs set frequency_hours = 48, enabled = false where competitor_id = $1 and signal_type = 'sku_price_change'", [id]);
        await sql("update public.competitors set active = false where id = $1", [id]);
        expect((await sql("select auto_check from public.competitors where id = $1", [id])).rows[0].auto_check).toBe(false);
        await sql("update public.competitors set auto_check = true where id = $1", [id]);

        const read = await sql("select count(*)::int as n from public.signal_configs where competitor_id = $1", [id]);
        expect(read.rows[0].n).toBe(SIGNAL_TYPES.length);

        await sql("delete from public.competitors where id = $1", [id]);
      });
    });

    it("saves a choice of products, each save counting as a new choice, and nothing else does", async () => {
      const version = async (sql: Sql) =>
        (await sql("select scope_version from public.competitors where id = $1", [competitorId])).rows[0].scope_version;
      const save = "update public.competitors set scope_mode = $2, scope_limit = $3, scope_handles = $4 where id = $1";

      await asOperator(async (sql) => {
        const added = await sql(
          "insert into public.competitors (name, domain, url, scope_mode, scope_limit, scope_handles) values ('Beta','beta.example','https://beta.example','whole_store',null,'{}') returning scope_version",
        );
        expect(added.rows[0].scope_version).toBe(1);

        await sql(save, [competitorId, "count", 10, []]);
        await sql(save, [competitorId, "count", 10, []]);
        expect(await version(sql)).toBe(3);
        await sql("update public.competitors set active = false where id = $1", [competitorId]);
        expect(await version(sql)).toBe(3);
        await sql(save, [competitorId, "specific", null, ["tee"]]);
        expect(await version(sql)).toBe(4);
      });
    });

    it.each([
      ["no number", "count", null, []],
      ["more than a check can read", "count", 501, []],
      ["no products", "specific", null, []],
      ["an unknown choice", "everything", 5, []],
    ])("refuses a choice of %s", async (_label, mode, limit, handles) => {
      await asOperator(async (sql) => {
        await expect(
          sql("update public.competitors set scope_mode = $2, scope_limit = $3, scope_handles = $4 where id = $1", [competitorId, mode, limit, handles]),
        ).rejects.toThrow(/competitors_scope_check/);
      });
    });

    it("cannot set the choice's version or read the saved readings", async () => {
      await asOperator(async (sql) => {
        await expect(sql("update public.competitors set scope_version = 9 where id = $1", [competitorId])).rejects.toThrow(/permission denied/);
      });
      await asOperator(async (sql) => {
        await expect(sql("select * from public.product_observations")).rejects.toThrow(/permission denied/);
      });
    });

    it("cannot write the columns the worker owns", async () => {
      await asOperator(async (sql) => {
        await sql("insert into public.signal_configs (competitor_id, signal_type, frequency_hours, enabled) values ($1,'catalog_change',24,true)", [competitorId]);
        await expect(sql("update public.signal_configs set last_change_at = now() where competitor_id = $1", [competitorId])).rejects.toThrow(/permission denied/);
      });
    });
  });

  describe("alerts and analysis", () => {
    it("marks an alert read and unread, touching only what the operator owns", async () => {
      await asOperator(async (sql) => {
        await sql("update public.alerts set is_read = true, read_at = now() where id = 7");
        await sql("update public.alerts set is_read = false, read_at = null where id = 7");
        await expect(sql("update public.alerts set summary = 'tampered' where id = 7")).rejects.toThrow(/permission denied/);
      });
    });

    it("saves an analysis, and replaces it when asked again (the upsert supabase-js sends)", async () => {
      const upsert = `insert into public.alert_analyses (alert_id, alternatives, deeper_impact, model, usage)
        values ($1, $2::jsonb, $3, $4, $5::jsonb)
        on conflict (alert_id) do update set
          alert_id = excluded.alert_id, alternatives = excluded.alternatives,
          deeper_impact = excluded.deeper_impact, model = excluded.model, usage = excluded.usage
        returning *`;

      await asOperator(async (sql) => {
        const usage = JSON.stringify({ input_tokens: 900, output_tokens: 300, thought_tokens: 1300, cached_tokens: 0 });
        const first = await sql(upsert, [7, "[]", "first take", "gemini-4-carbon", usage]);
        expect(first.rows[0].deeper_impact).toBe("first take");

        const again = await sql(upsert, [7, JSON.stringify([{ approach: "Hold", action: "x", tradeoff: "y" }]), "second take", "gemini-4-carbon", usage]);
        expect(again.rows[0].deeper_impact).toBe("second take");
        expect((await sql("select count(*)::int as n from public.alert_analyses where alert_id = 7")).rows[0].n).toBe(1);
      });
    });
  });

  describe("recommendation feedback", () => {
    const upsert = `insert into public.recommendation_feedback (alert_id, verdict, reason)
      values ($1, $2, $3)
      on conflict (alert_id) do update set alert_id = excluded.alert_id, verdict = excluded.verdict, reason = excluded.reason
      returning *`;

    it("saves a verdict with a reason, then replaces it (the upsert supabase-js sends)", async () => {
      await asOperator(async (sql) => {
        await sql(upsert, [7, "not_useful", "missing_constraint"]);
        const again = await sql(upsert, [7, "acted_on", null]);
        expect(again.rows[0]).toMatchObject({ verdict: "acted_on", reason: null });
        expect((await sql(upsert, [7, "drove_results", null])).rows[0]).toMatchObject({ verdict: "drove_results" });
        expect((await sql("select count(*)::int as n from public.recommendation_feedback")).rows[0].n).toBe(1);
      });
    });

    it("rejects an unknown verdict or reason", async () => {
      await asOperator(async (sql) => {
        await expect(sql(upsert, [7, "great", null])).rejects.toThrow(/check constraint/);
      });
      await asOperator(async (sql) => {
        await expect(sql(upsert, [7, "not_useful", "because"])).rejects.toThrow(/check constraint/);
      });
    });

    describe("the owner's answers about their business", () => {
      const save = `update public.brand_profile set stage = $1, target_niche = $2, pricing_posture = $3,
        priority_90d = $4, active_channels = $5, hero_products = $6`;
      const hero = (n: number) =>
        JSON.stringify(Array.from({ length: n }, (_, i) => ({ title: `P${i}`, handle: null, price: 20, category: null, margin_tier: null })));
      const growth = ["growth", null, "never_discount", "protect_margin", ["meta_ads"], hero(10)];
      const live = "insert into public.brand_profile (url) values ('https://mine.example')";
      const noStore = "insert into public.brand_profile (url, catalogue_source) values (null, 'described')";

      it("saves them, on the brand the profile belongs to", async () => {
        await asOperator(async (sql) => {
          await sql(live);
          await sql(save, growth);
          const row = (await sql("select p.*, b.id is not null as has_brand from public.brand_profile p left join public.brands b on b.id = p.brand_id")).rows[0];
          expect(row).toMatchObject({ stage: "growth", active_channels: ["meta_ads"], has_brand: true });
          expect(row.hero_products).toHaveLength(10);
        });
      });

      it("lets a business that is not selling yet do without a store, until it goes live", async () => {
        await asOperator(async (sql) => {
          await sql(noStore);
          await sql(save, ["early_prelaunch", "Cold brew", "bundle_preferred", "validate_offer", [], "[]"]);
          await expect(sql("update public.brand_profile set stage = 'early_live'")).rejects.toThrow(/stage_answers_check/);
        });
      });

      it.each([
        ["a stage without its other answers", ["growth", null, null, null, [], "[]"], /stage_answers_check/],
        ["a goal that does not fit the stage", ["growth", null, "never_discount", "validate_offer", [], "[]"], /priority_check/],
        ["an unknown channel", ["growth", null, "never_discount", "protect_margin", ["fax"], "[]"], /channels_check/],
        ["more than ten main products", [...growth.slice(0, 5), hero(11)], /hero_products_check/],
      ])("refuses %s", async (_label, values, reason) => {
        await asOperator(async (sql) => {
          await sql(live);
          await expect(sql(save, values)).rejects.toThrow(reason);
        });
      });

      it("cannot move the profile to another brand", async () => {
        await asOperator(async (sql) => {
          await sql(live);
          await expect(sql("update public.brand_profile set brand_id = gen_random_uuid()")).rejects.toThrow(/permission denied/);
        });
      });
    });

    it("saves the optional profile answers without touching other columns", async () => {
      await asOperator(async (sql) => {
        await sql("insert into public.brand_profile (url, catalogue_source) values (null, 'described')");
        await sql("update public.brand_profile set margin_limits = '35% floor', stock_constraints = null, target_customer = 'Home brewers'");
        const row = (await sql("select margin_limits, target_customer from public.brand_profile")).rows[0];
        expect(row).toMatchObject({ margin_limits: "35% floor", target_customer: "Home brewers" });
      });
    });
  });

  describe("channel drafts", () => {
    const record = `insert into public.agent_runs (trigger_type, alert_id, channel, outcome, model, tools_called, repair_attempts, guardrail_fails, tokens_in, tokens_out, cost_usd, latency_ms)
      values ('alert', 7, 'email_sms_klaviyo', $1, 'gemini-3.8-flash', '["own_products"]', 1, '["x"]', 10, 20, 0.0123, 900) returning trace_id, brand_id`;
    const saveDraft = "insert into public.channel_drafts (trace_id, alert_id, event, channel, draft) values ($1, 7, 'price_cut', $2, $3) returning *";

    it("records an attempt, saves its draft, and takes the owner's answer", async () => {
      await asOperator(async (sql) => {
        const run = (await sql(record, ["draft"])).rows[0];
        expect(run.brand_id).not.toBeNull();
        const draft = (await sql(saveDraft, [run.trace_id, "email_sms_klaviyo", "{}"])).rows[0];
        expect(draft).toMatchObject({ brand_id: run.brand_id, feedback: null });
        await sql("update public.channel_drafts set feedback = 'drove_results', feedback_at = now() where id = $1", [draft.id]);
        const spent = await sql("select cost_usd from public.agent_runs where created_at >= date_trunc('day', now() at time zone 'utc') at time zone 'utc'");
        expect(Number(spent.rows[0].cost_usd)).toBe(0.0123);
      });
    });

    it.each([
      ["take an attempt off the daily limit", "delete from public.agent_runs"],
      ["change what an attempt cost", "update public.agent_runs set cost_usd = 0"],
      ["rewrite a draft", "update public.channel_drafts set draft = '{}'"],
      ["move a rule to another brand", "insert into public.brand_rules (brand_id, rule_text) values (gen_random_uuid(), 'x y z')"],
    ])("cannot %s", async (_label, statement) => {
      await asOperator(async (sql) => {
        await expect(sql(statement)).rejects.toThrow(/permission denied/);
      });
    });

    it("refuses an unknown channel, outcome or answer", async () => {
      await asOperator(async (sql) => {
        await expect(sql(record, ["maybe"])).rejects.toThrow(/check constraint/);
      });
      await asOperator(async (sql) => {
        const run = (await sql(record, ["draft"])).rows[0];
        await expect(sql(saveDraft, [run.trace_id, "fax", "{}"])).rejects.toThrow(/check constraint/);
      });
    });

    it("adds and removes the owner's rules", async () => {
      await asOperator(async (sql) => {
        const rule = (await sql("insert into public.brand_rules (rule_text, channel) values ('No emojis', 'seo') returning id")).rows[0];
        await sql("delete from public.brand_rules where id = $1", [rule.id]);
        expect((await sql("select * from public.brand_rules")).rows).toHaveLength(0);
        await expect(sql("insert into public.brand_rules (rule_text) values ('  a  ')")).rejects.toThrow(/check constraint/);
      });
    });

    it("saves a lookup, replaces it, and clears old ones (the upsert supabase-js sends)", async () => {
      const upsert = `insert into public.agent_cache (key, value, expires_at) values ('page:x', $1, now() + $2::interval)
        on conflict (brand_id, key) do update set key = excluded.key, value = excluded.value, expires_at = excluded.expires_at`;
      await asOperator(async (sql) => {
        await sql(upsert, ["one", "1 day"]);
        await sql(upsert, ["two", "-1 day"]);
        expect((await sql("select value from public.agent_cache")).rows).toEqual([{ value: "two" }]);
        expect((await sql("delete from public.agent_cache where expires_at < now()")).rowCount).toBe(1);
      });
    });
  });

  describe("the Launch Blueprint", () => {
    const REPORT = `'{"rows": []}'::jsonb`;
    /** A finished one, as the worker leaves it. */
    const finished = async (sql: Sql) => {
      await sql("reset role");
      const { id } = (await sql(`insert into public.blueprints (status, report) values ('ready', ${REPORT}) returning id`)).rows[0];
      await sql("set local role authenticated");
      return id as string;
    };

    it("asks for one at a time, and clears one that died", async () => {
      await asOperator(async (sql) => {
        const asked = (await sql("insert into public.blueprints (status) values ('generating') returning *")).rows[0];
        expect(asked).toMatchObject({ status: "generating", report: null, brand_id: expect.any(String) });
        await sql("savepoint second");
        await expect(sql("insert into public.blueprints (status) values ('generating')")).rejects.toMatchObject({ code: "23505" });
        await sql("rollback to savepoint second");
        expect((await sql("select public.reap_stale_blueprints() as n")).rows[0].n).toBe(0);
        await sql("savepoint released");
        // now() stands still inside a transaction, so nothing is older than zero seconds.
        expect((await sql("select public.reap_stale_blueprints(max_age => '-1 seconds') as n")).rows[0].n).toBe(1);
        await sql("insert into public.blueprints (status) values ('generating')");
      });
    });

    it("saves a plan, its answer, and a draft and chat about it, and records what each cost", async () => {
      await asOperator(async (sql) => {
        const id = await finished(sql);
        const run = `insert into public.agent_runs (trigger_type, blueprint_id, purpose, channel, outcome, model, tools_called, repair_attempts, guardrail_fails, tokens_in, tokens_out, cost_usd, latency_ms)
          values ('blueprint', $1, $2, $3, 'draft', 'gemini-3.8-flash', '[]', 0, '[]', 10, 20, 0.01, 900) returning trace_id`;
        await sql(run, [id, "launch_plan", null]);
        const planned = await sql(
          "update public.blueprints set plan = '{}', plan_at = now(), plan_feedback = null, plan_feedback_at = null where id = $1 returning plan, plan_at, plan_feedback",
          [id],
        );
        expect(planned.rowCount).toBe(1);
        expect((await sql("update public.blueprints set plan_feedback = 'implemented', plan_feedback_at = now() where id = $1 and plan is not null returning id", [id])).rowCount).toBe(1);

        const trace = (await sql(run, [id, "channel_draft", "seo"])).rows[0].trace_id;
        await sql("insert into public.channel_drafts (trace_id, blueprint_id, event, channel, draft) values ($1, $2, null, 'seo', '{}')", [trace, id]);
        await sql("insert into public.conversations (alert_id, digest_id, blueprint_id, anchor, title) values (null, null, $1, 'blueprint', 'Where to start?')", [id]);
      });
    });

    it.each([
      ["write the comparison", "update public.blueprints set report = '{}'", /permission denied/],
      ["ask for one that is already finished", "insert into public.blueprints (status) values ('ready')", /row-level security/],
      ["delete one", "delete from public.blueprints", /permission denied/],
      ["save a draft about nothing", "insert into public.channel_drafts (trace_id, channel, draft) values (gen_random_uuid(), 'seo', '{}')", /channel_drafts_one_subject/],
      ["open a chat about nothing", "insert into public.conversations (title) values ('hi')", /conversations_anchored/],
    ])("cannot %s", async (_label, statement, error) => {
      await asOperator(async (sql) => {
        await expect(sql(statement)).rejects.toThrow(error);
      });
    });
  });

  describe("option feedback", () => {
    const upsert = `insert into public.option_feedback (alert_id, approach, choice, reason, outcome, chosen_at)
      values ($1, $2, $3, $4, null, $5)
      on conflict (alert_id, approach) do update set
        alert_id = excluded.alert_id, approach = excluded.approach, choice = excluded.choice,
        reason = excluded.reason, outcome = excluded.outcome, chosen_at = excluded.chosen_at
      returning *`;

    it("records a choice, lets the operator add an outcome, and clears it when the choice changes", async () => {
      await asOperator(async (sql) => {
        await sql(upsert, [7, "Hold the price", "chosen", null, new Date().toISOString()]);
        await sql("update public.option_feedback set outcome = 'helped' where alert_id = 7 and approach = 'Hold the price' and choice = 'chosen'");
        expect((await sql("select outcome from public.option_feedback")).rows[0].outcome).toBe("helped");

        const changed = await sql(upsert, [7, "Hold the price", "rejected", "missing_constraint", null]);
        expect(changed.rows[0]).toMatchObject({ choice: "rejected", reason: "missing_constraint", outcome: null });
        expect((await sql("select count(*)::int as n from public.option_feedback")).rows[0].n).toBe(1);
      });
    });

    it("rejects an unknown choice or outcome", async () => {
      await asOperator(async (sql) => {
        await expect(sql(upsert, [7, "x", "loved", null, null])).rejects.toThrow(/check constraint/);
      });
      await asOperator(async (sql) => {
        await sql(upsert, [7, "x", "chosen", null, null]);
        await expect(sql("update public.option_feedback set outcome = 'worked'")).rejects.toThrow(/check constraint/);
      });
    });
  });

  describe("brand profile", () => {
    it("creates the profile and then updates it", async () => {
      await asOperator(async (sql) => {
        await sql(
          `insert into public.brand_profile (url, name, platform, catalogue_source, categories, product_count, price_min, price_max, currency, audience, positioning, last_read_at)
           values ('https://mine.example','Mine','shopify','confirmed','{wallets}',120,40,140,'USD','Commuters','Specialist', now())`,
        );
        await sql("update public.brand_profile set name = 'Mine 2', categories = '{wallets,cardholders}', last_read_at = now()");
        expect((await sql("select name from public.brand_profile")).rows[0].name).toBe("Mine 2");
      });
    });
  });

  describe("competitor suggestions", () => {
    const insertIgnoringDuplicates = `insert into public.competitor_suggestions
        (domain, name, url, platform, verified, evidence, rationale, status, match_score, match_breakdown, compat)
      values ($1, $2, $3, 'shopify', true, '{}'::jsonb, 'why', 'suggested', 88, '[]'::jsonb, '{}'::jsonb)
      on conflict (brand_id, domain) do nothing returning *`;

    it("saves discovered suggestions, tolerates meeting one again, and lets them be accepted or dismissed", async () => {
      await asOperator(async (sql) => {
        const saved = await sql(insertIgnoringDuplicates, ["ekster.com", "Ekster", "https://ekster.com"]);
        expect(saved.rows).toHaveLength(1);

        const again = await sql(insertIgnoringDuplicates, ["ekster.com", "Ekster", "https://ekster.com"]);
        expect(again.rows).toHaveLength(0);

        await sql("update public.competitor_suggestions set status = 'accepted' where domain = 'ekster.com'");
        await sql("update public.competitor_suggestions set status = 'dismissed' where domain = 'ekster.com'");
        await sql("update public.competitor_suggestions set status = 'filtered' where domain = 'ekster.com'");
      });
    });

    it("keeps the dedupe key fixed: a suggestion's domain cannot be rewritten", async () => {
      await asOperator(async (sql) => {
        await sql(insertIgnoringDuplicates, ["ekster.com", "Ekster", "https://ekster.com"]);
        await expect(sql("update public.competitor_suggestions set domain = 'other.com' where domain = 'ekster.com'")).rejects.toThrow(/permission denied/);
      });
    });
  });

  describe("briefing and chat", () => {
    it("takes the briefing lock, and refuses a second one while one is generating", async () => {
      await asOperator(async (sql) => {
        const lock = await sql("insert into public.digests (status) values ('generating') returning *");
        expect(lock.rows[0].status).toBe("generating");

        await sql("savepoint second");
        await expect(sql("insert into public.digests (status) values ('generating')")).rejects.toThrow(/duplicate key|unique/);
        await sql("rollback to savepoint second");
      });
    });

    it("opens a conversation and records both sides of a turn", async () => {
      await asOperator(async (sql) => {
        const conversation = await sql(
          "insert into public.conversations (alert_id, digest_id, anchor, title) values (7, null, 'impact', 'Should I match?') returning *",
        );
        const id = conversation.rows[0].id;

        await sql("insert into public.messages (conversation_id, role, content) values ($1, 'user', 'Should I match?')", [id]);
        await sql("insert into public.messages (conversation_id, role, content, truncated) values ($1, 'assistant', 'Hold.', false)", [id]);

        const history = await sql("select role from public.messages where conversation_id = $1 order by created_at", [id]);
        expect(history.rows.map((r) => r.role)).toEqual(["user", "assistant"]);
      });
    });
  });
});
