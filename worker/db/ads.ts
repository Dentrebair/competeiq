import type { Ad } from "@/lib/ads/library";
import type { NoAdsReason } from "@/lib/alert-events";

import { getPipelineDb } from "./pool";

/** Ad checks (supabase/37): one a day for each competitor, shared by everything that changed. */

export interface SavedAdCheck {
  status: "running" | "done" | "failed";
  reason: NoAdsReason | null;
  page_url: string | null;
  ads: Ad[];
  complete: boolean;
}

export type AdCheckClaim = { outcome: "claimed"; id: string } | { outcome: "saved"; saved: SavedAdCheck } | { outcome: "off" | "limit" };

/** Take today's check for a competitor. The database counts it against the brand's month. */
export async function claimAdCheck(competitorId: string): Promise<AdCheckClaim> {
  const db = getPipelineDb();
  const { rows } = await db.query<{ check_id: string | null; outcome: "claimed" | "saved" | "off" | "limit" }>(
    "select check_id, outcome from public.claim_ad_check($1)",
    [competitorId],
  );
  const { check_id: id, outcome } = rows[0];
  if (outcome === "claimed") return { outcome, id: id! };
  if (outcome !== "saved") return { outcome };
  const { rows: saved } = await db.query<SavedAdCheck>(
    "select status, reason, page_url, ads, complete from public.ad_checks where id = $1",
    [id],
  );
  return { outcome, saved: saved[0] };
}

export async function saveAdCheck(id: string, result: SavedAdCheck & { run_id: string | null }): Promise<void> {
  await getPipelineDb().query(
    `update public.ad_checks
        set status = $2, reason = $3, page_url = $4, ads = $5::jsonb, complete = $6, run_id = $7
      where id = $1`,
    [id, result.status, result.reason, result.page_url, JSON.stringify(result.ads), result.complete, result.run_id],
  );
}

/** Today's ads for a competitor when they were already read, for work that must not pay for a look. */
export async function getLatestAds(competitorId: string, days: number): Promise<Ad[]> {
  const { rows } = await getPipelineDb().query<{ ads: Ad[] }>(
    `select ads from public.ad_checks
      where competitor_id = $1 and status = 'done' and checked_on > (now() at time zone 'utc')::date - $2::int
      order by checked_on desc limit 1`,
    [competitorId, days],
  );
  return rows[0]?.ads ?? [];
}
