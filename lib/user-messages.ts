/**
 * Plain-language messages for failures the operator can see.
 *
 * Raw database and network errors ("permission denied for table x", "fetch
 * failed") mean nothing to the person using the app and sometimes leak internals.
 * Each one is logged in full for whoever debugs it and replaced on screen with
 * one short sentence that says what happened and what to do.
 */

/** An error whose message was written for the owner, so it is shown as it is. */
export class ShownError extends Error {}

export const QUEUE_NOT_CONFIGURED = "Monitoring isn't set up on this server yet.";

const PATTERNS: [RegExp, string][] = [
  [/permission denied|row-level security|violates row-level/i, "You don't have permission to do that."],
  [/duplicate key|already exists/i, "That already exists."],
  [/jwt|not authenticated|auth session/i, "Your session expired. Sign in again."],
  [/_API_KEY is not set/i, "AI isn't set up on this server yet."],
  [/HTTP 429|quota|rate limit|HTTP 503|overloaded/i, "The AI service is busy. Try again in a few minutes."],
  [/did not answer within/i, "The AI took too long to answer. Try again."],
  [/fetch failed|network|could not reach|econn|enotfound|etimedout|timeout|timed out|socket|connection/i, "Couldn't reach the service. Try again in a moment."],
];

/** The message to show for a raw error, or `fallback` when it is not one we recognise. */
export function friendlyMessage(raw: unknown, fallback: string): string {
  if (raw instanceof ShownError) return raw.message;
  const text = raw instanceof Error ? raw.message : typeof raw === "string" ? raw : "";
  for (const [pattern, message] of PATTERNS) if (pattern.test(text)) return message;
  return fallback;
}

/** Log the raw error for the developer and return what the operator should read. */
export function userError(event: string, raw: unknown, fallback: string, context: Record<string, unknown> = {}): string {
  console.error(
    JSON.stringify({ event, ...context, error: raw instanceof Error ? raw.message : typeof raw === "string" ? raw : String(raw) }),
  );
  return friendlyMessage(raw, fallback);
}
