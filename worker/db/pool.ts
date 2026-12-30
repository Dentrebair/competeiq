import { Pool } from "pg";
import { requireEnv } from "@/lib/env";
import { databaseConnection } from "@/lib/queue/connection";
import { logError } from "../log";

/** The worker's own connection, and what every other file here shares. */

/**
 * The worker's own connection to Postgres, as the scoped `pipeline_worker`
 * role (supabase/07-pipeline-worker.sql). Separate pool from the one
 * worker/worker.ts opens for pg-boss/heartbeat — handlers are not handed that
 * pool today, and a lazy singleton here is simpler than threading one through.
 */
let pool: Pool | null = null;

export function getPipelineDb(): Pool {
  pool ??= new Pool({
    ...databaseConnection(requireEnv("PIPELINE_WORKER_DATABASE_URL")),
    application_name: "competeiq-worker-handlers",
    max: 4,
  });
  return pool;
}

/**
 * An UPDATE that matches no row reports success to Postgres, whether the row is
 * gone or row-level security is silently filtering it. Say so rather than let a
 * briefing sit "generating" with nothing in the logs.
 */
export function warnIfNoRowMatched(rowCount: number | null, operation: string, id: string): void {
  if (rowCount === 0) {
    logError(`${operation}_matched_no_row`, new Error(`No row was updated for ${id}`), { id });
  }
}
