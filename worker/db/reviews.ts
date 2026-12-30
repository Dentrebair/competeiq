import type { ReviewBrief } from "@/lib/reviews/brief";

import { getPipelineDb } from "./pool";

/** Review briefs (supabase/37). Off for every brand until its monthly limit is raised. */

export interface BriefJob {
  id: string;
  brand_id: string;
  competitor_id: string;
  competitor_name: string;
  url: string;
}

/** The brief to write, or null when it is already finished or its competitor is gone. */
export async function getBriefJob(id: string): Promise<BriefJob | null> {
  const { rows } = await getPipelineDb().query<BriefJob>(
    `select r.id, r.brand_id, r.competitor_id, c.name as competitor_name, c.url
       from public.review_briefs r join public.competitors c on c.id = r.competitor_id and c.brand_id = r.brand_id
      where r.id = $1 and r.status = 'generating' and r.run_id is null`,
    [id],
  );
  return rows[0] ?? null;
}

export async function saveBriefRun(id: string, runId: string): Promise<void> {
  await getPipelineDb().query("update public.review_briefs set run_id = $2 where id = $1 and status = 'generating'", [id, runId]);
}

export async function finishBrief(id: string, result: { brief: ReviewBrief } | { error: string }): Promise<void> {
  const brief = "brief" in result ? result.brief : null;
  await getPipelineDb().query(
    "update public.review_briefs set status = $2, brief = $3::jsonb, error = $4, generated_at = now() where id = $1 and status = 'generating'",
    [id, brief ? "ready" : "failed", brief && JSON.stringify(brief), "error" in result ? result.error : null],
  );
}

/** Written since `since`, for Monday's summary. */
export async function getFreshBriefs(brandId: string, since: Date): Promise<{ competitor_id: string; competitor_name: string }[]> {
  const { rows } = await getPipelineDb().query<{ competitor_id: string; competitor_name: string }>(
    `select distinct r.competitor_id, c.name as competitor_name
       from public.review_briefs r join public.competitors c on c.id = r.competitor_id and c.brand_id = r.brand_id
      where r.brand_id = $1 and r.status = 'ready' and r.generated_at >= $2`,
    [brandId, since],
  );
  return rows;
}

/**
 * Open a brief for each competitor due one: its brand has briefs, its automatic checks are on,
 * and nothing was tried in 30 days. A failed one counts, so a store whose reviews cannot be
 * read is not paid for again every hour.
 */
export async function requestDueBriefs(): Promise<string[]> {
  const db = getPipelineDb();
  const { rows } = await db.query<{ id: string }>(
    `select c.id from public.competitors c join public.brands b on b.id = c.brand_id
      where b.active and b.max_review_briefs_per_month > 0 and c.active and c.auto_check
        and not exists (select 1 from public.review_briefs r where r.competitor_id = c.id and r.requested_at > now() - interval '30 days')
      order by c.created_at`,
  );
  const opened: string[] = [];
  for (const { id } of rows) {
    const { rows: asked } = await db.query<{ brief_id: string | null; outcome: string }>("select brief_id, outcome from public.request_review_brief($1)", [id]);
    if (asked[0]?.outcome === "claimed" && asked[0].brief_id) opened.push(asked[0].brief_id);
  }
  return opened;
}
