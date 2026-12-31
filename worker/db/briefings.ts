import type { BrandProfileInput, DigestAlertInput } from "@/lib/pipeline/digest-request";
import type { DigestPattern, ModelUsage, PriorityAction } from "@/lib/types/database";
import { getPipelineDb, warnIfNoRowMatched } from "./pool";

/** The briefing and the owner's profile it is written for. */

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

/**
 * What a briefing is written from: changes the brand has not read, at stores still on its list.
 * The same rule as the tabs on Alerts (`tabOf` in lib/overview.ts), so a store that was removed
 * and the first look at a new one are left out here too.
 */
export async function getUnreadAlertsForDigest(brandId: string): Promise<DigestAlertInput[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<DigestAlertInput>(
    `select id, competitor_name, signal_type, event, severity, summary, impact, recommended_action,
            matched_product, created_at
       from public.alerts a
      where a.is_read = false and a.brand_id = $1
        and a.event is distinct from 'first_check'
        and not (a.event is null and coalesce(a.product_title, '') like 'Baseline established%')
        and exists (select 1 from public.competitors c
                     where c.brand_id = a.brand_id and (c.id = a.competitor_id or c.name = a.competitor_name))
      order by a.created_at desc`,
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
