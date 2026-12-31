import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { asLogin, login } from "./logins";

/**
 * Ad checks, messages, follow-ups and review briefs: the worker's own SQL as its restricted
 * login, and the owner's writes as supabase-js sends them (npm run test:queue).
 */

const WORKER_URL = process.env.QUEUE_TEST_WORKER_URL ?? "";
const ADMIN_URL = process.env.QUEUE_TEST_ADMIN_URL ?? "";

describe.skipIf(!WORKER_URL || !ADMIN_URL)("ads, messages and follow-ups", () => {
  let admin: Client;
  let pool: typeof import("@/worker/db");
  let messages: typeof import("@/worker/db/messages");
  let ads: typeof import("@/worker/db/ads");
  let reviews: typeof import("@/worker/db/reviews");
  let brandId: string;
  let competitorId: string;

  const rows = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await admin.query(sql, params)).rows as T[];
  const asOwner = async (fn: Parameters<typeof asLogin>[2]) => asLogin(admin, await login(admin, "owner@example.com"), fn);
  const addAlert = (id: number) =>
    admin.query(
      `insert into public.alerts (id, brand_id, workflow, competitor_id, competitor_name, signal_type, severity, summary, recommended_action, ai_available, dedupe_key, event, delta_pct, facts)
       values ($1::bigint, $2, 'worker', $3, 'Rival', 'promo_discount', 'high', 's', 'a', true, 'k' || $1::bigint::text, 'promotion', -20.5, '{"ads":{"status":"none"}}')`,
      [id, brandId, competitorId],
    );

  beforeAll(async () => {
    process.env.PIPELINE_WORKER_DATABASE_URL = WORKER_URL;
    pool = await import("@/worker/db");
    messages = await import("@/worker/db/messages");
    ads = await import("@/worker/db/ads");
    reviews = await import("@/worker/db/reviews");
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
    brandId = (await rows<{ id: string }>("select id from public.brands"))[0].id;
  });

  afterAll(async () => {
    await admin.query("truncate public.competitors, public.alerts, public.brand_delivery, public.deliveries, public.usage_log cascade");
    await admin.query("update public.brands set max_ad_checks_per_month = 10, max_review_briefs_per_month = 0");
    await pool.getPipelineDb().end();
    await admin.end();
  });

  beforeEach(async () => {
    await admin.query("truncate public.competitors, public.alerts, public.brand_delivery, public.deliveries, public.usage_log cascade");
    await admin.query("update public.brands set max_ad_checks_per_month = 10, max_review_briefs_per_month = 0, active = true");
    competitorId = (await rows<{ id: string }>("insert into public.competitors (brand_id, name, domain, url) values ($1, 'Rival', 'rival.example', 'https://rival.example') returning id", [brandId]))[0].id;
    await addAlert(7);
    await addAlert(8);
  });

  describe("a paid ad check", () => {
    const AD = { id: "1", text: "t", hook: "h", links: [], started: null, catalogue: false, url: "u" };

    it("is taken once a day, kept for the rest of it, and counted against the month", async () => {
      const first = await ads.claimAdCheck(competitorId);
      expect(first.outcome).toBe("claimed");
      if (first.outcome !== "claimed") return;
      await ads.saveAdCheck(first.id, { status: "done", reason: null, page_url: "p", ads: [AD], complete: true, run_id: "r1" });
      expect(await ads.claimAdCheck(competitorId)).toEqual({ outcome: "saved", saved: { status: "done", reason: null, page_url: "p", ads: [AD], complete: true } });
      expect(await ads.getLatestAds(competitorId, 30)).toEqual([AD]);
      expect(await rows("select kind from public.usage_log")).toEqual([{ kind: "ad_check" }]);
    });

    it("stops at the month's limit, which deleting a competitor does not reset, and at zero", async () => {
      await admin.query("update public.brands set max_ad_checks_per_month = 1");
      await ads.claimAdCheck(competitorId);
      await admin.query("delete from public.competitors where id = $1", [competitorId]);
      const again = (await rows<{ id: string }>("insert into public.competitors (brand_id, name, domain, url) values ($1, 'R2', 'r2.example', 'https://r2.example') returning id", [brandId]))[0].id;
      expect(await ads.claimAdCheck(again)).toEqual({ outcome: "limit" });
      await admin.query("update public.brands set max_ad_checks_per_month = 0");
      expect(await ads.claimAdCheck(again)).toEqual({ outcome: "off" });
    });

    it("records its cost once for a run", async () => {
      for (let i = 0; i < 2; i++) await pool.recordLookupCost(brandId, "meta_ads", "run-ads", 0.17);
      expect(await rows("select kind, purpose, cost_usd::float as usd from public.usage_log")).toEqual([{ kind: "check_cost", purpose: "meta_ads", usd: 0.17 }]);
    });
  });

  describe("where messages go", () => {
    it("is the owner's own login address, whoever saves it, and never readable for Slack", async () => {
      await asOwner(async (sql) => {
        await sql("insert into public.brand_delivery (email_on, slack_webhook, weekly_on) values (true, 'https://hooks.slack.com/services/T1/B2/abc', false)");
        const { rows: seen } = await sql("select email, email_on, slack_connected, weekly_on from public.brand_delivery");
        expect(seen).toEqual([{ email: "owner@example.com", email_on: true, slack_connected: true, weekly_on: false }]);
        await sql("update public.brand_delivery set slack_webhook = null");
        expect((await sql("select slack_connected from public.brand_delivery")).rows).toEqual([{ slack_connected: false }]);
      });
    });

    it.each(["https://evil.example/services/T1/B2/abc", "https://hooks.slack.com.evil.example/services/T/B/x", "http://hooks.slack.com/services/T/B/x", "https://hooks.slack.com/services/T/B/x?y=1"])("refuses %s as a Slack address", async (address) => {
      await asOwner(async (sql) => expect(sql("insert into public.brand_delivery (slack_webhook) values ($1)", [address])).rejects.toThrow(/check constraint/));
    });

    it("is nowhere for a brand that chose neither, or whose pilot has ended", async () => {
      expect(await messages.getDestination(brandId)).toBeNull();
      await admin.query("insert into public.brand_delivery (brand_id, email, email_on) values ($1, 'o@example.com', false)", [brandId]);
      expect(await messages.getDestination(brandId)).toBeNull();
      await admin.query("update public.brand_delivery set email_on = true");
      expect(await messages.getDestinations()).toEqual([{ brand_id: brandId, email: "o@example.com", slack_webhook: null, weekly_on: true }]);
      await admin.query("update public.brands set active = false");
      expect(await messages.getDestinations()).toEqual([]);
    });
  });

  it("sends each message once: a failed one can be taken again, a sent or running one cannot", async () => {
    const take = () => messages.claimDeliveries(brandId, "email", "alert", [{ dedupeKey: "alert:7", alertId: 7 }, { dedupeKey: "alert:8", alertId: 8 }]);
    const claimed = await take();
    expect(claimed).toHaveLength(2);
    expect(await take()).toEqual([]);
    await messages.settleDeliveries([claimed[0].id], "Busy.");
    await messages.settleDeliveries([claimed[1].id], null);
    expect((await take()).map((c) => c.dedupe_key)).toEqual([claimed[0].dedupe_key]);
    expect(await messages.claimDeliveries(brandId, "slack", "alert", [{ dedupeKey: "alert:7", alertId: 7 }])).toHaveLength(1);
  });

  it("reads alerts back as the app knows them, and only the brand's own", async () => {
    const [alert] = await messages.getAlerts(brandId, ["7"]);
    expect(alert).toMatchObject({ id: 7, delta_pct: -20.5, event: "promotion", facts: { ads: { status: "none" } } });
    expect(typeof alert.created_at).toBe("string");
    expect(await messages.getAlerts("00000000-0000-0000-0000-000000000000", ["7"])).toEqual([]);
  });

  describe("asking how it went", () => {
    const ago = (hours: number) => admin.query("update public.alert_follow_ups set first_action_at = now() - make_interval(hours => $1)", [hours]);
    const due = async () => (await messages.getAlertsToAskAbout(brandId)).map((a) => a.id);

    it("starts a day after the first thing they did, ends after three, and happens once", async () => {
      expect(await messages.recordAction(brandId, 7, "rival_link", "email")).toBe(true);
      await messages.recordAction(brandId, 7, "ad_link", "slack");
      expect(await rows("select first_action, source from public.alert_follow_ups")).toEqual([{ first_action: "rival_link", source: "email" }]);
      await admin.query("delete from public.alert_follow_ups");
      await messages.recordAction(brandId, 7, "open_calculator", "slack");
      expect(await rows("select first_action, source from public.alert_follow_ups")).toEqual([{ first_action: "open_calculator", source: "slack" }]);
      await admin.query("delete from public.alert_follow_ups");
      await messages.recordAction(brandId, 7, "rival_link", "email");
      for (const [hours, expected] of [[1, []], [23, []], [25, [7]], [71, [7]], [73, []]] as const) {
        await ago(hours);
        expect(await due(), `${hours} hours`).toEqual(expected);
      }
      await ago(30);
      await messages.markAsked(brandId, [7]);
      expect(await due()).toEqual([]);
    });

    it("is not needed once they answered, and an opinion is not an answer", async () => {
      await messages.recordAction(brandId, 7, "rival_link", "email");
      await ago(30);
      await admin.query("insert into public.recommendation_feedback (alert_id, verdict) values (7, 'useful')");
      expect(await due()).toEqual([7]);
      await messages.recordAnswer(brandId, 7, "no_time");
      expect(await due()).toEqual([]);
    });

    it("keeps a result over an older question's answer, and ignores another brand's alert", async () => {
      await messages.recordAnswer(brandId, 7, "drove_results");
      await messages.recordAnswer(brandId, 7, "acted_on");
      expect(await rows("select verdict from public.recommendation_feedback")).toEqual([{ verdict: "drove_results" }]);
      const stranger = "00000000-0000-0000-0000-000000000000";
      expect(await messages.recordAnswer(stranger, 8, "acted_on")).toBe(false);
      expect(await messages.recordAction(stranger, 8, "ad_link", "email")).toBe(false);
      expect(await rows("select 1 from public.alert_follow_ups")).toEqual([]);
    });

    it("asks whether it worked a week after they say they acted", async () => {
      await messages.recordAnswer(brandId, 7, "acted_on");
      expect(await messages.getAlertsActedOn(brandId)).toEqual([]);
      await admin.query("alter table public.recommendation_feedback disable trigger user");
      await admin.query("update public.recommendation_feedback set updated_at = now() - interval '8 days'");
      await admin.query("alter table public.recommendation_feedback enable trigger user");
      expect((await messages.getAlertsActedOn(brandId)).map((a) => a.id)).toEqual([7]);
    });

    it("remembers a message sent in the last day", async () => {
      expect(await messages.askedRecently(brandId)).toBe(false);
      const [claim] = await messages.claimDeliveries(brandId, "email", "check_in", [{ dedupeKey: "check-in:1" }]);
      await messages.settleDeliveries([claim.id], null);
      expect(await messages.askedRecently(brandId)).toBe(true);
    });

    it("teaches the draft they copied, and never replaces an answer given on the draft itself", async () => {
      await asOwner(async (sql) => {
        const { trace_id } = (await sql("insert into public.agent_runs (trigger_type, alert_id, channel, model, outcome) values ('alert', 7, 'seo', 'm', 'draft') returning trace_id")).rows[0];
        const { id } = (await sql("insert into public.channel_drafts (trace_id, alert_id, channel, draft) values ($1, 7, 'seo', '{}') returning id", [trace_id])).rows[0];
        await sql("insert into public.alert_follow_ups (alert_id, first_action, draft_id) values (7, 'copy_draft', $1)", [id]);
        const said = async () => (await sql("select feedback from public.channel_drafts")).rows[0].feedback;
        const answer = (verdict: string, reason: string | null = null) =>
          sql("insert into public.recommendation_feedback (alert_id, verdict, reason) values (7, $1, $2) on conflict (alert_id) do update set alert_id = excluded.alert_id, verdict = excluded.verdict, reason = excluded.reason", [verdict, reason]);
        await answer("no_time");
        expect(await said()).toBe("no_time");
        await answer("acted_on");
        expect(await said()).toBe("implemented");
        await sql("update public.channel_drafts set feedback = 'not_relevant'");
        await answer("drove_results");
        expect(await said()).toBe("not_relevant");
      });
    });
  });

  describe("review briefs", () => {
    const asked = async () => (await rows(`insert into public.review_briefs (brand_id, competitor_id) values ('${brandId}', '${competitorId}') returning id`))[0].id as string;

    it("are read once, and paid for once", async () => {
      const id = await asked();
      expect(await reviews.getBriefJob(id)).toMatchObject({ competitor_name: "Rival", url: "https://rival.example", facebook_page_url: null });
      await reviews.saveBriefRun(id, "run-r");
      // A job that runs again after it was paid for stops there.
      expect(await reviews.getBriefJob(id)).toBeNull();
      await reviews.finishBrief(id, { brief: { reviews_read: 9, reddit_read: 0, oldest: null, newest: null, themes: [], hooks: [] } });
      expect(await reviews.getFreshBriefs(brandId, new Date(Date.now() - 60_000))).toEqual([{ competitor_id: competitorId, competitor_name: "Rival" }]);
    });

    it("say so when they could not be written", async () => {
      const id = await asked();
      await reviews.finishBrief(id, { error: "No reviews." });
      expect(await rows("select status, error from public.review_briefs")).toEqual([{ status: "failed", error: "No reviews." }]);
      expect(await reviews.getFreshBriefs(brandId, new Date(0))).toEqual([]);
    });
  });

  it("reports how many sent alerts were acted on within 48 hours, from when they acted, not when asked", async () => {
    for (const id of [7, 8]) {
      const [claim] = await messages.claimDeliveries(brandId, "email", "alert", [{ dedupeKey: `alert:${id}`, alertId: id }]);
      await messages.settleDeliveries([claim.id], null);
    }
    await admin.query("update public.deliveries set created_at = now() - interval '4 days'");
    await messages.recordAction(brandId, 7, "rival_link", "email");
    await admin.query("update public.alert_follow_ups set first_action_at = now() - interval '3 days'");
    await messages.recordAnswer(brandId, 7, "acted_on");
    expect(await rows("select alerts_sent::int, acted_within_48h::int, acted_pct::int, not_answered::int from public.pilot_action_report(14)")).toEqual([
      { alerts_sent: 2, acted_within_48h: 1, acted_pct: 50, not_answered: 1 },
    ]);
  });
});
