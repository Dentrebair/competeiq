import type { Job, Queue, WorkOptions } from "pg-boss";

import type { AlertAction, FollowUpAnswer } from "@/lib/follow-up";
import type { LinkSource } from "@/lib/notify/links";
import type { SignalType } from "@/lib/signals";

/**
 * Every kind of Processing Job, in one place.
 *
 * Shared by the worker, which creates the queues and runs the handlers, and by
 * the website, which only adds jobs. Type imports only, so either side can load
 * it.
 *
 * A queue's policy is fixed when the queue is first created, so choose it here
 * deliberately:
 *   short      at most one job waiting per singletonKey. Scrapes queued while
 *              the pipeline is paused collapse to one per competitor.
 *   exclusive  at most one job waiting or running per singletonKey. A duplicate
 *              Apify notification is ignored while the first is in flight. Once
 *              that job has finished a late duplicate is accepted, so handlers
 *              must be idempotent.
 */

export interface JobData {
  /**
   * Start one Apify scrape for a competitor. Queued by its schedule or by Run
   * Now. `signalTypes`, when present, restricts which signals
   * process_apify_run evaluates from this run's data — the picker on Run
   * Now. Undefined (the schedule) means no restriction: every live signal is
   * evaluated, same as before this field existed.
   *
   * `trigger` is set when a person asked for the check. Anything without it came
   * from a schedule, and is refused while automatic checks are off.
   */
  start_scrape: { competitorId: string; signalTypes?: SignalType[]; trigger?: "manual" };
  /** Turn one finished Collection Run into Alerts and a new Baseline. */
  process_apify_run: { runId: string };
  /** Fill in the digest row the app locked. */
  generate_digest: { digestId: string };
  /**
   * Once a day, set up by the worker itself. Writes a briefing only while a competitor
   * has automatic checks on and something important changed; otherwise does nothing.
   */
  daily_briefing: Record<string, never>;
  /**
   * The backstop for a lost completion webhook. Fixed, always-on (scheduled
   * once at worker startup, not per-competitor, never enqueued by the app) —
   * catches any scrape_runs row stuck in running/processing well past how
   * long a real run has ever taken. Replaced a per-run check_apify_run job
   * that polled once 30 minutes after each run and rescheduled itself every
   * 5 minutes until resolved (removed — this sweep resolves the same cases
   * in minutes instead of 30, and has no reschedule chain that can break).
   * No payload: it queries the database for whatever is stale right now.
   */
  sweep_stale_runs: Record<string, never>;
  /** Compare the followed competitors for the Blueprint row the app opened. Reads saved checks; starts none. */
  build_blueprint: { blueprintId: string };
  /** Email or post new alerts, or the test an owner asked for. Does nothing for a brand that has neither switched on. */
  send_message: { kind: "alerts"; brandId: string; alertIds: string[] } | { kind: "test"; brandId: string; channel: LinkSource; requestId: string };
  /**
   * What an owner did from a link in an email or a Slack message (app/api/go). They may not be
   * logged in there, so the app passes on what the signed link allows and the worker writes it.
   */
  record_action: { brandId: string; alertId: number; source: LinkSource } & ({ action: AlertAction } | { answer: FollowUpAnswer });
  /** Every hour, set up by the worker itself: how did it go, Monday's summary, and review briefs that are due. */
  send_follow_ups: Record<string, never>;
  /** Read a competitor's unhappy reviews for the row that was opened. Off unless a brand's limit is raised. */
  build_review_brief: { briefId: string };
  /** Write down what a finished Apify run cost, a few minutes later, once Apify has added it up. */
  record_run_cost: { runId: string; lookup?: { brandId: string; purpose: PaidLookup } };
}

/** Apify runs that are not a check of a store. */
export type PaidLookup = "meta_ads" | "reviews";

export type JobName = keyof JobData;

interface JobDefinition {
  queue: Omit<Queue, "name">;
  work: WorkOptions;
}

export const JOBS = {
  start_scrape: {
    queue: { policy: "short", retryLimit: 2, retryDelay: 300, retryBackoff: true, expireInSeconds: 300 },
    // includeMetadata so the handler can read job.retryCount (worker/db/runs.ts,
    // scrape_runs.retry_count) — the plain Job type pg-boss otherwise hands
    // a handler doesn't carry it, only JobWithMetadata does.
    // Polled often: Run Now is a click the operator is watching, and a 10 second poll
    // plus connection latency measured 37 seconds from click to first row.
    work: { batchSize: 1, pollingIntervalSeconds: 2, includeMetadata: true },
  },
  process_apify_run: {
    queue: {
      policy: "exclusive",
      retryLimit: 5,
      retryDelay: 60,
      retryBackoff: true,
      expireInSeconds: 900,
    },
    work: { batchSize: 1, pollingIntervalSeconds: 2 },
  },
  generate_digest: {
    queue: { policy: "exclusive", retryLimit: 2, retryDelay: 60, expireInSeconds: 1200 },
    work: { batchSize: 1, pollingIntervalSeconds: 10 },
  },
  daily_briefing: {
    queue: { policy: "exclusive", retryLimit: 2, retryDelay: 300, expireInSeconds: 120 },
    work: { batchSize: 1, pollingIntervalSeconds: 60 },
  },
  sweep_stale_runs: {
    // No retry: the next scheduled tick, one minute later, is already a retry.
    queue: { policy: "exclusive", retryLimit: 0, expireInSeconds: 120 },
    work: { batchSize: 1, pollingIntervalSeconds: 15 },
  },
  build_blueprint: {
    // One retry covers a worker that stopped part way. A failure it can explain is written down instead.
    queue: { policy: "exclusive", retryLimit: 1, retryDelay: 10, expireInSeconds: 300 },
    // Someone is watching the page.
    work: { batchSize: 1, pollingIntervalSeconds: 2 },
  },
  send_message: {
    // About half an hour of tries while a mail service is down. What was sent is never sent again.
    queue: { policy: "exclusive", retryLimit: 5, retryDelay: 60, retryBackoff: true, expireInSeconds: 120 },
    work: { batchSize: 1, pollingIntervalSeconds: 3 },
  },
  record_action: {
    queue: { policy: "standard", retryLimit: 5, retryDelay: 30, retryBackoff: true, expireInSeconds: 60 },
    work: { batchSize: 1, pollingIntervalSeconds: 5 },
  },
  send_follow_ups: {
    // No retry: the next one is an hour away, and whatever was not sent is still due then.
    queue: { policy: "exclusive", retryLimit: 0, expireInSeconds: 600 },
    work: { batchSize: 1, pollingIntervalSeconds: 60 },
  },
  build_review_brief: {
    // Not tried again by itself: it is paid for, and the owner can ask again.
    queue: { policy: "exclusive", retryLimit: 0, expireInSeconds: 600 },
    work: { batchSize: 1, pollingIntervalSeconds: 5 },
  },
  record_run_cost: {
    queue: { policy: "exclusive", retryLimit: 5, retryDelay: 60, retryBackoff: true, expireInSeconds: 60 },
    work: { batchSize: 1, pollingIntervalSeconds: 60 },
  },
} satisfies Record<JobName, JobDefinition>;

export type JobHandlers = {
  [N in JobName]?: (jobs: Job<JobData[N]>[]) => Promise<void>;
};
