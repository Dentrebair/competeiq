import { log, logError } from "./log";

/**
 * What the worker's database role needs, and which migration grants it.
 *
 * A migration that was never applied (or was applied to a different project)
 * otherwise shows up as "permission denied for table x" in the middle of a run,
 * on a card, long after the cause. Checking at startup turns it into one clear
 * line naming the file to run. Only grants added after the base worker setup
 * (07) are listed: those are the ones that get missed.
 */
export const REQUIRED_PRIVILEGES: {
  table: string;
  /** Set when the grant is on one column; a column that does not exist yet counts as missing. */
  column?: string;
  privilege: "SELECT" | "INSERT" | "UPDATE";
  migration: string;
}[] = [
  { table: "public.brand_profile", privilege: "SELECT", migration: "09-worker-reads-brand-profile.sql" },
  { table: "public.scrape_runs", column: "status", privilege: "UPDATE", migration: "11-run-progress-and-delete.sql" },
  { table: "public.competitor_compat", privilege: "INSERT", migration: "22-competitor-match-and-compat.sql" },
  { table: "public.competitor_compat", privilege: "UPDATE", migration: "22-competitor-match-and-compat.sql" },
  { table: "public.scrape_runs", column: "collected", privilege: "UPDATE", migration: "27-scrape-run-collected.sql" },
  { table: "public.competitor_compat", column: "evidence", privilege: "INSERT", migration: "25-competitor-compat-evidence.sql" },
  { table: "public.alerts", column: "impact_score", privilege: "INSERT", migration: "26-alert-impact-score.sql" },
  { table: "public.competitors", column: "scope_mode", privilege: "SELECT", migration: "30-monitoring-scope.sql" },
  { table: "public.scrape_runs", column: "scope", privilege: "INSERT", migration: "30-monitoring-scope.sql" },
  { table: "public.competitor_products", column: "scope_version", privilege: "UPDATE", migration: "30-monitoring-scope.sql" },
  { table: "public.competitors", column: "auto_check", privilege: "SELECT", migration: "32-automatic-checks.sql" },
  { table: "public.alerts", column: "event", privilege: "INSERT", migration: "33-growth-alerts.sql" },
  { table: "public.competitor_products", column: "missing_since", privilege: "UPDATE", migration: "33-growth-alerts.sql" },
  { table: "public.digests", column: "status", privilege: "INSERT", migration: "33-growth-alerts.sql" },
  { table: "public.brand_rules", privilege: "SELECT", migration: "34-channel-drafts.sql" },
  { table: "public.product_observations", column: "product_type", privilege: "INSERT", migration: "35-launch-blueprints.sql" },
  { table: "public.blueprints", column: "report", privilege: "UPDATE", migration: "35-launch-blueprints.sql" },
  { table: "public.agent_runs", column: "cost_usd", privilege: "INSERT", migration: "35-launch-blueprints.sql" },
  { table: "public.alerts", column: "brand_id", privilege: "INSERT", migration: "36-pilot-brands.sql" },
  { table: "public.brands", column: "active", privilege: "SELECT", migration: "36-pilot-brands.sql" },
  { table: "public.usage_log", column: "cost_usd", privilege: "INSERT", migration: "36-pilot-brands.sql" },
  { table: "public.competitors", column: "facebook_page_url", privilege: "SELECT", migration: "37-ads-delivery-reviews.sql" },
  { table: "public.brands", column: "show_stock_counts", privilege: "SELECT", migration: "37-ads-delivery-reviews.sql" },
  { table: "public.brands", column: "max_review_briefs_per_month", privilege: "SELECT", migration: "37-ads-delivery-reviews.sql" },
  { table: "public.product_observations", column: "units_left", privilege: "INSERT", migration: "37-ads-delivery-reviews.sql" },
  { table: "public.ad_checks", column: "ads", privilege: "UPDATE", migration: "37-ads-delivery-reviews.sql" },
  { table: "public.brand_delivery", column: "slack_webhook", privilege: "SELECT", migration: "37-ads-delivery-reviews.sql" },
  { table: "public.deliveries", privilege: "INSERT", migration: "37-ads-delivery-reviews.sql" },
  { table: "public.alert_follow_ups", column: "asked_at", privilege: "UPDATE", migration: "37-ads-delivery-reviews.sql" },
  { table: "public.recommendation_feedback", column: "verdict", privilege: "INSERT", migration: "37-ads-delivery-reviews.sql" },
  { table: "public.review_briefs", column: "brief", privilege: "UPDATE", migration: "37-ads-delivery-reviews.sql" },
];

type Query = (text: string, values: unknown[]) => Promise<{ rows: { ok: boolean }[] }>;

/** The required privileges the worker's role does not have, with the migration that grants each. */
export async function missingPrivileges(query: Query): Promise<typeof REQUIRED_PRIVILEGES> {
  const missing: typeof REQUIRED_PRIVILEGES = [];
  for (const need of REQUIRED_PRIVILEGES) {
    try {
      const { rows } = need.column
        ? await query("select has_column_privilege(current_user, $1, $2, $3) as ok", [need.table, need.column, need.privilege])
        : await query("select has_table_privilege(current_user, $1, $2) as ok", [need.table, need.privilege]);
      if (!rows[0]?.ok) missing.push(need);
    } catch {
      // has_column_privilege raises when the column itself is not there yet: the migration is missing.
      if (need.column) missing.push(need);
      else throw new Error(`Could not check ${need.privilege} on ${need.table}`);
    }
  }
  return missing;
}

/** Log, never throw: a missing grant should be loud, not stop the worker from doing everything else. */
export async function reportMissingPrivileges(query: Query): Promise<void> {
  try {
    const missing = await missingPrivileges(query);
    if (missing.length === 0) {
      log("worker_privileges_ok");
      return;
    }
    for (const m of missing) {
      logError("worker_missing_privilege", new Error(`The worker cannot ${m.privilege} ${m.table}${m.column ? `.${m.column}` : ""}. Run supabase/${m.migration}.`), {
        table: m.table,
        privilege: m.privilege,
        migration: m.migration,
      });
    }
  } catch (error) {
    logError("worker_privilege_check_failed", error);
  }
}
