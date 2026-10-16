import { describe, expect, it } from "vitest";

import { describeStartFailure } from "@/worker/start-errors";

const apify = (status: number, text: string, detail?: string) =>
  new Error(`Failed to start Apify run for https://x.com: ${status} ${text}${detail ? ` — ${detail}` : ""}`);

describe("describeStartFailure", () => {
  it.each([
    [new Error("Missing required environment variable: APP_URL. Copy .env.local.example"), "The worker is missing a setting (APP_URL). Add it and restart the worker."],
    [apify(401, "Unauthorized"), "Apify rejected our access token. Check APIFY_API_TOKEN."],
    [apify(402, "Payment Required"), "Apify refused the run. The account may be out of credit or usage."],
    [apify(429, "Too Many Requests"), "Apify is busy. We'll try again shortly."],
    [apify(503, "Unavailable"), "Apify had a problem. We'll try again shortly."],
    [apify(400, "Bad Request", "Input is not valid"), "Apify refused the run: Input is not valid"],
    [apify(400, "Bad Request"), "Apify refused the run."],
    [new Error("fetch failed"), "Couldn't reach Apify. We'll try again shortly."],
    [new Error("No active competitor abc to scrape"), "This competitor is paused or no longer exists."],
    ["something odd", "Couldn't start the check. We'll try again shortly."],
  ])("%s", (error, expected) => {
    expect(describeStartFailure(error)).toBe(expected);
  });

  it("never shows a stack trace or raw status line", () => {
    const message = describeStartFailure(new Error("boom\n    at x (file.ts:1:1)"));
    expect(message).not.toMatch(/at x|file\.ts/);
  });
});
