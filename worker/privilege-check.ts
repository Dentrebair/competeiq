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
export const REQUIRED_PRIVILEGES: { table: string; privilege: "SELECT" | "INSERT" | "UPDATE"; migration: string }[] = [
  { table: "public.brand_profile", privilege: "SELECT", migration: "09-worker-reads-brand-profile.sql" },
  { table: "public.scrape_runs", privilege: "UPDATE", migration: "11-run-progress-and-delete.sql / 19" },
  { table: "public.competitor_compat", privilege: "INSERT", migration: "22-competitor-match-and-compat.sql" },
  { table: "public.competitor_compat", privilege: "UPDATE", migration: "22-competitor-match-and-compat.sql" },
];

type Query = (text: string, values: unknown[]) => Promise<{ rows: { ok: boolean }[] }>;

/** The required privileges the worker's role does not have, with the migration that grants each. */
export async function missingPrivileges(query: Query): Promise<typeof REQUIRED_PRIVILEGES> {
  const missing: typeof REQUIRED_PRIVILEGES = [];
  for (const need of REQUIRED_PRIVILEGES) {
    const { rows } = await query("select has_table_privilege(current_user, $1, $2) as ok", [need.table, need.privilege]);
    if (!rows[0]?.ok) missing.push(need);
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
      logError("worker_missing_privilege", new Error(`The worker cannot ${m.privilege} ${m.table}. Run supabase/${m.migration}.`), {
        table: m.table,
        privilege: m.privilege,
        migration: m.migration,
      });
    }
  } catch (error) {
    logError("worker_privilege_check_failed", error);
  }
}
