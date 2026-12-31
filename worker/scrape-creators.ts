import { SOCIAL } from "@/lib/quotas";

import { log, logError } from "./log";

/**
 * Reading public Reddit threads and what is said in video ads, through ScrapeCreators.
 *
 * Paid in credits, so each piece of work gets its own reader with a ceiling. Never throws:
 * anything it cannot answer is null, and what it was for carries on without it. The key goes
 * in a header, never in an address, because addresses end up in logs.
 *
 * Never sends `allow_long_transcription`: that costs ten credits for each minute of video.
 */

const API = "https://api.scrapecreators.com";

/** Off until the worker has a key. Everything that uses it works without. */
export const canListen = (): boolean => Boolean(process.env.SCRAPECREATORS_API_KEY?.trim());

export interface SocialReader {
  read(path: string, params: Record<string, string>): Promise<unknown>;
  /** What it has cost so far. */
  credits(): number;
}

export function socialReader(maxCredits: number = SOCIAL.maxCredits): SocialReader {
  let spent = 0;
  let stopped = !canListen();
  const until = Date.now() + SOCIAL.totalSeconds * 1000;

  async function once(path: string, params: Record<string, string>): Promise<{ body: unknown; again: boolean }> {
    const response = await fetch(`${API}${path}?${new URLSearchParams(params)}`, {
      headers: { "x-api-key": process.env.SCRAPECREATORS_API_KEY!.trim() },
      signal: AbortSignal.timeout(Math.max(1, Math.min(SOCIAL.timeoutSeconds * 1000, until - Date.now()))),
      redirect: "error",
    });
    if (response.ok) {
      const body = (await response.json()) as { credits_charged?: unknown };
      // Said on every reply but the transcript's, which costs one at most.
      const charged = Number(body?.credits_charged ?? 1);
      spent += Number.isFinite(charged) && charged >= 0 ? charged : 1;
      return { body, again: false };
    }
    log("social_read_refused", { path, status: response.status });
    // A bad key or no credit left will not get better during this job.
    if (response.status === 401 || response.status === 402) stopped = true;
    return { body: null, again: response.status === 500 || response.status === 503 };
  }

  return {
    credits: () => spent,
    async read(path, params) {
      try {
        for (let attempt = 0; attempt < 2; attempt++) {
          if (stopped || spent >= maxCredits || Date.now() >= until) return null;
          const { body, again } = await once(path, params);
          if (!again) return body;
          await new Promise((resolve) => setTimeout(resolve, SOCIAL.retryAfterMs));
        }
      } catch (error) {
        logError("social_read_failed", error, { path });
      }
      return null;
    },
  };
}
