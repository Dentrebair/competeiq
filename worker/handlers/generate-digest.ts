import type { Job } from "pg-boss";

import { priceCutIn } from "@/lib/agent/guardrails";
import { GeminiError, geminiJsonWithUsage, isGeminiConfigured, modelFor, type JsonResult } from "@/lib/gemini";
import type { PricingPosture } from "@/lib/merchant-profile";
import { addUse, modelUse, type ModelUse } from "@/lib/model-cost";
import type { JobData } from "@/lib/queue/jobs";
import {
  DIGEST_MAX_TOKENS,
  DIGEST_SYSTEM_PROMPT,
  DIGEST_SCHEMA,
  type DigestOutput,
} from "@/lib/pipeline/digest-prompt";
import { buildDigestUserContent, type DigestAlertInput } from "@/lib/pipeline/digest-request";
import type { PriorityAction } from "@/lib/types/database";
import { log, logError } from "../log";
import { saveAiUse } from "../spend";
import {
  getDigestLock,
  getUnreadAlertsForDigest,
  getActiveCompetitorNames,
  getBrandProfile,
  getLastReadyDigestPeriodEnd,
  writeDigestReady,
  writeDigestFailure,
} from "../db";

/** Matches WF-03's node settings: Retry on Fail, Max Tries 2, Wait Between Tries 5000. */
const MODEL_RETRY_ATTEMPTS = 2;
const MODEL_RETRY_DELAY_MS = 5000;

/** Usually about ten seconds. The room is for a long day of alerts and a slow service. */
const DIGEST_TIMEOUT_MS = 270_000;

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Fill in the digest row the app locked — replaces WF-03.
 *
 * Unlike process_apify_run, a model failure here is terminal rather than
 * retried by the job queue: WF-03's own design writes status='failed' rather
 * than leaving the lock stuck at 'generating' (which the app's 15-minute
 * reaper would otherwise have to clean up). So a model failure, after its own
 * retries, does not rethrow — the job "succeeds" by recording the failure.
 * An upstream failure (can't read alerts, lock vanished) does rethrow, since
 * nothing was attempted yet and pg-boss's own retry is appropriate there.
 */
export async function generateDigest(jobs: Job<JobData["generate_digest"]>[]): Promise<void> {
  for (const job of jobs) {
    try {
      await runGenerateDigest(job.data.digestId);
    } catch (error) {
      logError("generate_digest_failed", error, { digestId: job.data.digestId });
      throw error;
    }
  }
}

async function runGenerateDigest(digestId: string): Promise<void> {
  const lock = await getDigestLock(digestId);
  if (!lock) {
    throw new Error(`Digest ${digestId} is not (or is no longer) in 'generating' state`);
  }

  const [alerts, competitorNames, brand, lastPeriodEnd] = await Promise.all([
    getUnreadAlertsForDigest(lock.brand_id),
    getActiveCompetitorNames(lock.brand_id),
    getBrandProfile(lock.brand_id),
    getLastReadyDigestPeriodEnd(lock.brand_id),
  ]);

  const periodEnd = new Date();
  const periodStart = periodStartFor(lastPeriodEnd, alerts, periodEnd);
  const userContent = buildDigestUserContent({ alerts, competitorNames, brand, periodStart, periodEnd });

  let result;
  let spent: ModelUse | null = null;
  try {
    result = await generateDigestContent(userContent, brand?.pricing_posture, (use) => {
      spent = addUse(spent, use);
    }).finally(() => saveAiUse(lock.brand_id, "briefing", spent));
  } catch (error) {
    await writeDigestFailure(digestId, error instanceof Error ? error.message : String(error));
    return;
  }

  const output = result.data;
  if (!output) {
    await writeDigestFailure(digestId, "The model returned no output");
    return;
  }

  await writeDigestReady({
    digestId,
    headline: output.headline,
    priorityAction: output.priority_action,
    patterns: output.patterns,
    quietCompetitors: output.quiet_competitors,
    // The real bigint ids of every alert actually sent — distinct from the
    // string citations inside priority_action/patterns (see digest-request.ts).
    alertIds: alerts.map((a) => a.id),
    periodStart,
    periodEnd,
    modelUsage: result.usage,
  });
}

/**
 * No previous ready digest → the earliest unread alert; no alerts either →
 * a day back, so a fresh install's first digest reports a sane window instead
 * of an instant one.
 */
function periodStartFor(
  lastPeriodEnd: Date | null,
  alerts: DigestAlertInput[],
  periodEnd: Date,
): Date {
  if (lastPeriodEnd) return lastPeriodEnd;
  if (alerts.length > 0) {
    const earliest = alerts.reduce(
      (min, a) => (a.created_at < min ? a.created_at : min),
      alerts[0].created_at,
    );
    return new Date(earliest);
  }
  return new Date(periodEnd.getTime() - ONE_DAY_MS);
}

type CheckedDigest = Omit<DigestOutput, "priority_action"> & { priority_action: PriorityAction | null };

async function generateDigestContent(
  userContent: string,
  posture: PricingPosture | null | undefined,
  onSpend: (use: ModelUse) => void,
): Promise<JsonResult<CheckedDigest>> {
  if (!isGeminiConfigured()) {
    // Said plainly in the failed row, rather than a connection error three
    // attempts later: this is a missing setting, not a flaky service.
    throw new Error("GEMINI_API_KEY is not set, so the briefing cannot be written.");
  }

  let correction = "";
  for (let attempt = 0; attempt < MODEL_RETRY_ATTEMPTS; attempt++) {
    try {
      const result = await geminiJsonWithUsage<DigestOutput>(userContent + correction, DIGEST_SCHEMA, {
        tier: "reasoning",
        system: DIGEST_SYSTEM_PROMPT,
        // Low finds the patterns across competitors. High can run for minutes (see ANALYSIS_CALL).
        thinking: "low",
        maxOutputTokens: DIGEST_MAX_TOKENS,
        timeoutMs: DIGEST_TIMEOUT_MS,
      });
      onSpend(modelUse(result.model, result.usage));
      const { action, competitor } = result.data?.priority_action ?? {};
      const cut = priceCutIn(action, posture, competitor);
      if (!cut) return result;
      if (attempt === MODEL_RETRY_ATTEMPTS - 1) {
        // No priority action beats one the owner has ruled out. The rest of the briefing stands.
        log("recommendation_withheld", { where: "briefing", reason: cut });
        return { ...result, data: { ...result.data, priority_action: null } };
      }
      correction = `\n\nYour last answer's priority action was "${cut}". The owner has ruled out price cuts. Choose something else.`;
    } catch (error) {
      // An answer that was cut off was still paid for.
      if (error instanceof GeminiError && error.usage) onSpend(modelUse(modelFor("reasoning"), error.usage));
      if (attempt === MODEL_RETRY_ATTEMPTS - 1) throw error;
      logError("digest_model_call_retrying", error, { attempt });
      await new Promise((resolve) => setTimeout(resolve, MODEL_RETRY_DELAY_MS));
    }
  }
  throw new Error("unreachable");
}
