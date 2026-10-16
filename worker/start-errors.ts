/**
 * What the card should say when a scrape could not be started. The raw cause
 * (a missing variable, an HTTP status) goes to the log; the operator gets what
 * happened and whether it will fix itself.
 */
export function describeStartFailure(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);

  const missing = /Missing required environment variable: (\w+)/.exec(text);
  if (missing) return `The worker is missing a setting (${missing[1]}). Add it and restart the worker.`;

  const apify = /Failed to start Apify run[\s\S]*?: (\d{3})\b[^—]*(?:— ([\s\S]*))?$/.exec(text);
  if (apify) {
    const status = Number(apify[1]);
    const detail = apify[2]?.trim();
    if (status === 401) return "Apify rejected our access token. Check APIFY_API_TOKEN.";
    if (status === 402 || status === 403) return "Apify refused the run. The account may be out of credit or usage.";
    if (status === 429) return "Apify is busy. We'll try again shortly.";
    if (status >= 500) return "Apify had a problem. We'll try again shortly.";
    return detail ? `Apify refused the run: ${detail}` : "Apify refused the run.";
  }

  if (/fetch failed|network|econn|enotfound|etimedout|timed out/i.test(text)) {
    return "Couldn't reach Apify. We'll try again shortly.";
  }
  if (/No active competitor/i.test(text)) return "This competitor is paused or no longer exists.";

  return "Couldn't start the check. We'll try again shortly.";
}
