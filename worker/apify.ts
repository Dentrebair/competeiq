import { requireEnv } from "@/lib/env";

/**
 * Every call the worker makes to Apify. The token goes in a header, never in an address:
 * addresses end up in logs.
 */

const API = "https://api.apify.com/v2";

const authorization = () => ({ Authorization: `Bearer ${requireEnv("APIFY_API_TOKEN")}` });

/**
 * Verified against a live `GET /v2/actor-runs/{id}` response (run 7K7t0Nh2X0lqm7i9D,
 * Death Wish Coffee, 2026-08-23): it is wrapped in `data`, and these are its field names.
 */
export interface ApifyRun {
  id: string;
  /** READY, RUNNING, TIMING-OUT or ABORTING while it goes on; one of ENDED once it is over. */
  status: string;
  defaultDatasetId: string | null;
  /** Added up after the run ends, so it can be 0 or missing for a while (worker/spend.ts). */
  usageTotalUsd?: number;
}

const ENDED = ["SUCCEEDED", "FAILED", "ABORTED", "TIMED-OUT"];
export const hasEnded = (status: string | undefined): boolean => ENDED.includes(status ?? "");

/** `waitSeconds` (up to 60) has Apify hold the reply until the run ends. */
export async function getRun(runId: string, waitSeconds?: number): Promise<ApifyRun> {
  const response = await fetch(`${API}/actor-runs/${runId}${waitSeconds ? `?waitForFinish=${waitSeconds}` : ""}`, { headers: authorization() });
  if (!response.ok) throw new Error(`Failed to fetch Apify run ${runId}: ${response.status} ${response.statusText}`);
  return ((await response.json()) as { data: ApifyRun }).data;
}

export async function getItems<T>(datasetId: string): Promise<T[]> {
  const response = await fetch(`${API}/datasets/${datasetId}/items`, { headers: authorization() });
  if (!response.ok) throw new Error(`Failed to fetch Apify dataset ${datasetId}: ${response.status} ${response.statusText}`);
  return (await response.json()) as T[];
}

export interface StartOptions {
  /** Named in the error when Apify refuses. */
  label: string;
  timeoutSeconds: number;
  /** The most the run may cost. Apify stops it there. */
  maxUsd?: number;
  /** Already encoded, as Apify wants it. */
  webhooks?: string;
}

/** An Actor is its id, or `owner~name`. */
export async function startRun(actor: string, input: object, { label, timeoutSeconds, maxUsd, webhooks }: StartOptions): Promise<ApifyRun> {
  const query = [
    webhooks ? `webhooks=${webhooks}` : null,
    `timeout=${timeoutSeconds}`,
    maxUsd === undefined ? null : `maxTotalChargeUsd=${maxUsd}`,
  ].filter(Boolean);
  const response = await fetch(`${API}/actors/${actor}/runs?${query.join("&")}`, {
    method: "POST",
    headers: { ...authorization(), "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) {
    // Apify says exactly what it objected to; "400 Bad Request" alone hides it.
    const detail = await response
      .json()
      .then((body: { error?: { message?: string } }) => body.error?.message)
      .catch(() => undefined);
    throw new Error(`Failed to start Apify run for ${label}: ${response.status} ${response.statusText}${detail ? ` — ${detail}` : ""}`);
  }
  return ((await response.json()) as { data: ApifyRun }).data;
}

export interface FinishedRun<T> {
  run: ApifyRun;
  /** Empty unless it succeeded. */
  items: T[];
}

/**
 * Start a run and stay with it to the end, for the small lookups that belong to a job already
 * under way. One that is still going a little past its own time limit is stopped, so it
 * cannot go on costing money with nobody waiting for it.
 */
export async function runToEnd<T>(
  actor: string,
  input: object,
  options: StartOptions & { onStart?: (runId: string) => Promise<void> },
): Promise<FinishedRun<T>> {
  let run = await startRun(actor, input, options);
  await options.onStart?.(run.id);
  const deadline = Date.now() + (options.timeoutSeconds + 15) * 1000;
  while (!hasEnded(run.status) && Date.now() < deadline) {
    const left = Math.ceil((deadline - Date.now()) / 1000);
    run = await getRun(run.id, Math.min(60, Math.max(1, left)));
  }
  if (!hasEnded(run.status)) {
    await fetch(`${API}/actor-runs/${run.id}/abort`, { method: "POST", headers: authorization() });
    run = { ...(await getRun(run.id, 10)), status: "TIMED-OUT" };
  }
  const items = run.status === "SUCCEEDED" && run.defaultDatasetId ? await getItems<T>(run.defaultDatasetId) : [];
  return { run, items };
}
