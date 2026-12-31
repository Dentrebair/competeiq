import type { ReviewBrief } from "@/lib/reviews/brief";

import { getPipelineDb } from "./pool";

/** Review briefs (supabase/37). Off for every brand until its monthly limit is raised. */

export interface BriefJob {
  id: string;
  brand_id: string;
  competitor_id: string;
  competitor_name: string;
  url: string;
  facebook_page_url: string | null;
}

/** The brief to write, or null when it is already finished or its competitor is gone. */
export async function getBriefJob(id: string): Promise<BriefJob | null> {
  const { rows } = await getPipelineDb().query<BriefJob>(
    `select r.id, r.brand_id, r.competitor_id, c.name as competitor_name, c.url, c.facebook_page_url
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
