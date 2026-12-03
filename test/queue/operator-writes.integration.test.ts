import { Client, type QueryResult } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { SIGNAL_TYPES } from "@/lib/signals";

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

  type Sql = (text: string, params?: unknown[]) => Promise<QueryResult<Record<string, unknown>>>;

  /** Run statements as the operator, then roll everything back. */
  const asOperator = async (fn: (sql: Sql) => Promise<void>) => {
    await admin.query("begin");
    try {
      await admin.query("set local role authenticated");
      await fn((text, params) => admin.query(text, params));
    } finally {
      await admin.query("rollback");
    }
  };

  beforeAll(async () => {
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
  });

  afterAll(async () => {
    await admin?.end();
  });

  beforeEach(async () => {
    await admin.query("truncate public.competitors, public.alerts, public.digests, public.competitor_suggestions, public.brand_profile cascade");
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

        const read = await sql("select count(*)::int as n from public.signal_configs where competitor_id = $1", [id]);
        expect(read.rows[0].n).toBe(SIGNAL_TYPES.length);

        await sql("delete from public.competitors where id = $1", [id]);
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
        const first = await sql(upsert, [7, "[]", "first take", "gemini-4-argon", usage]);
        expect(first.rows[0].deeper_impact).toBe("first take");

        const again = await sql(upsert, [7, JSON.stringify([{ approach: "Hold", action: "x", tradeoff: "y" }]), "second take", "gemini-4-argon", usage]);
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

    it("saves the optional profile answers without touching other columns", async () => {
      await asOperator(async (sql) => {
        await sql("insert into public.brand_profile (url, catalogue_source) values (null, 'described')");
        await sql("update public.brand_profile set margin_limits = '35% floor', stock_constraints = null, target_customer = 'Home brewers'");
        const row = (await sql("select margin_limits, target_customer from public.brand_profile")).rows[0];
        expect(row).toMatchObject({ margin_limits: "35% floor", target_customer: "Home brewers" });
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
      on conflict (domain) do nothing returning *`;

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
