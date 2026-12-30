import type { BrandProfileInput, DigestAlertInput } from "@/lib/pipeline/digest-request";
import type { DigestPattern, ModelUsage, PriorityAction } from "@/lib/types/database";
import { getPipelineDb, warnIfNoRowMatched } from "./pool";

/** The daily briefing and the owner's profile it is written for. */

export interface DigestLockRow {
  id: string;
  brand_id: string;
}

/** The lock row the app's requestDigest() already inserted. Null if it's not (or no longer) 'generating'. */
export async function getDigestLock(digestId: string): Promise<DigestLockRow | null> {
  const db = getPipelineDb();
  const { rows } = await db.query<DigestLockRow>(
    `select id, brand_id from public.digests where id = $1 and status = 'generating'`,
    [digestId],
  );
  return rows[0] ?? null;
}

export interface BriefingNewsRow {
  brand_id: string;
  important: number;
}

/**
 * The brands a briefing may be written for without anyone asking: those with a competitor
 * on automatic checks. `important` counts what needs attention and arrived in the last day
 * and after that brand's last briefing. Automatic checks are off by default, so by default
 * there are none.
 */
export async function getBriefingNews(): Promise<BriefingNewsRow[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<BriefingNewsRow>(
    `select b.id as brand_id,
            (select count(*)::int from public.alerts a
              where a.brand_id = b.id and not a.is_read and a.event is distinct from 'price_cut_held'
                and (lower(a.severity) in ('critical', 'high', 'medium') or not a.ai_available)
                and a.created_at > greatest(
                  now() - interval '24 hours',
                  (select max(d.generated_at) from public.digests d where d.brand_id = b.id and d.status = 'ready'))) as important
       from public.brands b
      where b.active
        and exists (select 1 from public.competitors c where c.brand_id = b.id and c.active and c.auto_check)
      order by b.id`,
  );
  return rows;
}

/** Take a brand's one-briefing-at-a-time lock. Null when its briefing is already being written. */
export async function takeDigestLock(brandId: string): Promise<string | null> {
  const db = getPipelineDb();
  await db.query("select public.reap_stale_digests()");
  const { rows } = await db.query<{ id: string }>(
    // The unique index covers only rows in 'generating', so its predicate has to be named.
    `insert into public.digests (status, brand_id) values ('generating', $1)
     on conflict (brand_id) where status = 'generating' do nothing
     returning id`,
    [brandId],
  );
  return rows[0]?.id ?? null;
}

/** Every alert the brand has not read — WF-03 never filtered by a time window either (docs/n8n-claude-calls.md § 2). */
export async function getUnreadAlertsForDigest(brandId: string): Promise<DigestAlertInput[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<DigestAlertInput>(
    `select id, competitor_name, signal_type, event, severity, summary, impact, recommended_action,
            matched_product, created_at
       from public.alerts
      where is_read = false and brand_id = $1
      order by created_at desc`,
    [brandId],
  );
  return rows;
}

/** All of the brand's monitored competitors, not just the ones with alerts — quiet_competitors needs the full roster. */
export async function getActiveCompetitorNames(brandId: string): Promise<string[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<{ name: string }>(
    `select name from public.competitors where active and brand_id = $1 order by name`,
    [brandId],
  );
  return rows.map((row) => row.name);
}

/** Null until onboarding has run — callers can then generalise rather than inventing brand context. */
export async function getBrandProfile(brandId: string): Promise<BrandProfileInput | null> {
  const db = getPipelineDb();
  const { rows } = await db.query<BrandProfileInput>(
    `select p.*, coalesce(
        (select json_agg(json_build_object('channel', r.channel, 'rule_text', r.rule_text) order by r.created_at)
           from public.brand_rules r where r.brand_id = p.brand_id), '[]'::json) as rules
       from public.brand_profile p where p.brand_id = $1`,
    [brandId],
  );
  return rows[0] ?? null;
}

/**
 * Where the brand's previous digest's window ended, so consecutive digests don't gap
 * or overlap in their reported period. Null on the first digest ever.
 */
export async function getLastReadyDigestPeriodEnd(brandId: string): Promise<Date | null> {
  const db = getPipelineDb();
  const { rows } = await db.query<{ period_end: string | null }>(
    `select period_end from public.digests
      where status = 'ready' and period_end is not null and brand_id = $1
      order by generated_at desc nulls last
      limit 1`,
    [brandId],
  );
  return rows[0]?.period_end ? new Date(rows[0].period_end) : null;
}

export interface WriteDigestReadyParams {
  digestId: string;
  headline: string;
  /** Null when the only action offered was one the owner has ruled out. */
  priorityAction: PriorityAction | null;
  patterns: DigestPattern[];
  quietCompetitors: string[];
  alertIds: number[];
  periodStart: Date;
  periodEnd: Date;
  modelUsage: ModelUsage;
}

/** `where status = 'generating'` matches WF-03's own PATCH — updates the lock row, never inserts a new one. */
export async function writeDigestReady(params: WriteDigestReadyParams): Promise<void> {
  const db = getPipelineDb();
  const result = await db.query(
    `update public.digests set
       status = 'ready',
       headline = $2,
       priority_action = $3,
       patterns = $4,
       quiet_competitors = $5,
       alert_ids = $6,
       alert_count = $7,
       period_start = $8,
       period_end = $9,
       model_usage = $10,
       generated_at = now()
     where id = $1 and status = 'generating'`,
    [
      params.digestId,
      params.headline,
      JSON.stringify(params.priorityAction),
      JSON.stringify(params.patterns),
      params.quietCompetitors,
      params.alertIds,
      params.alertIds.length,
      params.periodStart.toISOString(),
      params.periodEnd.toISOString(),
      JSON.stringify(params.modelUsage),
    ],
  );
  warnIfNoRowMatched(result.rowCount, "write_digest_ready", params.digestId);
}

/**
 * Terminal, not retried (mirrors WF-03: "still PATCH the row — set
 * status='failed'... leaving it at 'generating' is the one outcome to avoid").
 */
export async function writeDigestFailure(digestId: string, message: string): Promise<void> {
  const db = getPipelineDb();
  const result = await db.query(
    `update public.digests set status = 'failed', error = $2 where id = $1 and status = 'generating'`,
    [digestId, message],
  );
  warnIfNoRowMatched(result.rowCount, "write_digest_failure", digestId);
}
