import type { Job } from "pg-boss";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { JobData } from "@/lib/queue/jobs";

/**
 * generate_digest against a mocked model and database — no network, no
 * Postgres, no real model call.
 */

const model = vi.hoisted(() => ({ run: vi.fn(), configured: { current: true } }));
vi.mock("@/lib/gemini", async (original) => ({
  ...(await original<typeof import("@/lib/gemini")>()),
  geminiJsonWithUsage: model.run,
  isGeminiConfigured: () => model.configured.current,
}));

const db = vi.hoisted(() => ({
  getDigestLock: vi.fn(),
  getUnreadAlertsForDigest: vi.fn(),
  getActiveCompetitorNames: vi.fn(),
  getBrandProfile: vi.fn(),
  getLastReadyDigestPeriodEnd: vi.fn(),
  writeDigestReady: vi.fn(),
  writeDigestFailure: vi.fn(),
  recordWorkerAiUse: vi.fn(),
}));
vi.mock("@/worker/db", () => db);

const { generateDigest } = await import("@/worker/handlers/generate-digest");

function jobFor(digestId: string): Job<JobData["generate_digest"]>[] {
  return [{ data: { digestId } } as Job<JobData["generate_digest"]>];
}

const ALERT = {
  id: 42,
  competitor_name: "Acme Co",
  signal_type: "sku_price_change",
  severity: "high",
  summary: "Price dropped.",
  impact: "Pressures entry price.",
  recommended_action: "Reprice.",
  created_at: "2026-09-10T00:00:00.000Z",
};

const PARSED_OUTPUT = {
  headline: "A quiet day.",
  priority_action: {
    action: "Reprice the widget",
    why_now: "Competitor undercut by 20%",
    competitor: "Acme Co",
    related_alert_ids: ["42"],
  },
  patterns: [],
  quiet_competitors: ["Other Co"],
  period_start: "2026-09-09T00:00:00.000Z",
  period_end: "2026-09-10T00:00:00.000Z",
};

function modelSucceeds(usage: Partial<{ input_tokens: number; output_tokens: number; thought_tokens: number }> = {}) {
  model.run.mockResolvedValue({
    data: PARSED_OUTPUT,
    model: "gemini-4-carbon",
    usage: {
      input_tokens: usage.input_tokens ?? 1000,
      output_tokens: usage.output_tokens ?? 200,
      thought_tokens: usage.thought_tokens ?? 0,
      cached_tokens: 0,
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  model.configured.current = true;
  db.getDigestLock.mockResolvedValue({ id: "digest-1", brand_id: "brand-1" });
  db.getUnreadAlertsForDigest.mockResolvedValue([ALERT]);
  db.getActiveCompetitorNames.mockResolvedValue(["Acme Co", "Other Co"]);
  db.getBrandProfile.mockResolvedValue(null);
  db.getLastReadyDigestPeriodEnd.mockResolvedValue(null);
  db.writeDigestReady.mockResolvedValue(undefined);
  db.writeDigestFailure.mockResolvedValue(undefined);
});

describe("generateDigest", () => {
  it("writes the digest ready with the parsed output and real alert ids", async () => {
    modelSucceeds({ input_tokens: 5000, output_tokens: 800, thought_tokens: 3000 });

    await generateDigest(jobFor("digest-1"));

    expect(db.writeDigestFailure).not.toHaveBeenCalled();
    expect(db.writeDigestReady).toHaveBeenCalledTimes(1);
    const call = db.writeDigestReady.mock.calls[0][0];
    expect(call.digestId).toBe("digest-1");
    expect(call.headline).toBe(PARSED_OUTPUT.headline);
    expect(call.priorityAction).toEqual(PARSED_OUTPUT.priority_action);
    expect(call.quietCompetitors).toEqual(["Other Co"]);
    // Real bigint id from the DB row, not the string citation in priority_action.
    expect(call.alertIds).toEqual([42]);
    // Thinking is billed separately from the answer, so it is recorded, not folded in.
    expect(call.modelUsage).toEqual({ input_tokens: 5000, output_tokens: 800, thought_tokens: 3000, cached_tokens: 0 });
  });

  it("reads only the brand the briefing is for, and files its cost there", async () => {
    modelSucceeds({ input_tokens: 5000, output_tokens: 800, thought_tokens: 3200 });
    await generateDigest(jobFor("digest-1"));
    for (const read of [db.getUnreadAlertsForDigest, db.getActiveCompetitorNames, db.getBrandProfile, db.getLastReadyDigestPeriodEnd]) {
      expect(read).toHaveBeenCalledExactlyOnceWith("brand-1");
    }
    expect(db.recordWorkerAiUse).toHaveBeenCalledExactlyOnceWith("brand-1", {
      purpose: "briefing", model: "gemini-4-carbon", tokens_in: 5000, tokens_out: 4000, cost_usd: expect.closeTo(0.105),
    });
  });

  it("uses the previous ready digest's period_end as this one's period_start", async () => {
    modelSucceeds();
    db.getLastReadyDigestPeriodEnd.mockResolvedValue(new Date("2026-09-08T12:00:00.000Z"));

    await generateDigest(jobFor("digest-1"));

    const call = db.writeDigestReady.mock.calls[0][0];
    expect(call.periodStart.toISOString()).toBe("2026-09-08T12:00:00.000Z");
  });

  it("includes operator-authored business context in the briefing prompt", async () => {
    modelSucceeds();
    db.getBrandProfile.mockResolvedValue({
      name: "Acme Co",
      categories: ["widgets"],
      price_min: 20,
      price_max: 80,
      currency: "USD",
      priorities: "Protect premium positioning",
      notes: "Do not discount below 30% gross margin.",
    });

    await generateDigest(jobFor("digest-context"));

    expect(model.run.mock.calls[0][0]).toContain("Protect premium positioning");
    expect(model.run.mock.calls[0][0]).toContain("Do not discount below 30% gross margin.");
  });

  it("falls back to the earliest unread alert when there is no previous digest", async () => {
    modelSucceeds();
    db.getUnreadAlertsForDigest.mockResolvedValue([
      { ...ALERT, id: 1, created_at: "2026-09-05T00:00:00.000Z" },
      { ...ALERT, id: 2, created_at: "2026-09-07T00:00:00.000Z" },
    ]);

    await generateDigest(jobFor("digest-1"));

    const call = db.writeDigestReady.mock.calls[0][0];
    expect(call.periodStart.toISOString()).toBe("2026-09-05T00:00:00.000Z");
    expect(call.alertIds).toEqual([1, 2]);
  });

  it("falls back to 24 hours back when there is neither a previous digest nor any alerts", async () => {
    modelSucceeds();
    db.getUnreadAlertsForDigest.mockResolvedValue([]);

    await generateDigest(jobFor("digest-1"));

    const call = db.writeDigestReady.mock.calls[0][0];
    const spanMs = call.periodEnd.getTime() - call.periodStart.getTime();
    expect(spanMs).toBe(24 * 60 * 60 * 1000);
    expect(call.alertIds).toEqual([]);
  });

  it("writes a terminal failure, without throwing, when the model fails on every retry", async () => {
    model.run.mockRejectedValue(new Error("the model is down"));

    await expect(generateDigest(jobFor("digest-1"))).resolves.toBeUndefined();

    expect(model.run).toHaveBeenCalledTimes(2); // matches WF-03: Max Tries 2
    expect(db.writeDigestReady).not.toHaveBeenCalled();
    expect(db.writeDigestFailure).toHaveBeenCalledWith("digest-1", expect.stringContaining("the model is down"));
  }, 10_000);

  it("writes a terminal failure when the model returns no output", async () => {
    model.run.mockResolvedValue({ data: null, model: "m", usage: {} });

    await generateDigest(jobFor("digest-1"));

    expect(db.writeDigestReady).not.toHaveBeenCalled();
    expect(db.writeDigestFailure).toHaveBeenCalledWith("digest-1", expect.stringContaining("no output"));
  });

  it("uses the reasoning model at low thinking, with the briefing prompt and schema", async () => {
    modelSucceeds();

    await generateDigest(jobFor("digest-1"));

    const [content, schema, options] = model.run.mock.calls[0];
    expect(content).toContain("Acme Co");
    expect(schema).toMatchObject({ required: expect.arrayContaining(["headline", "priority_action"]) });
    expect(options).toMatchObject({ tier: "reasoning", thinking: "low" });
    expect(options.system).toContain("morning intelligence briefing");
  });

  it("says plainly that the key is missing, instead of failing three ways", async () => {
    model.configured.current = false;

    await generateDigest(jobFor("digest-1"));

    expect(model.run).not.toHaveBeenCalled();
    expect(db.writeDigestFailure).toHaveBeenCalledWith("digest-1", expect.stringContaining("GEMINI_API_KEY"));
  });

  it("throws (for pg-boss to retry) rather than writing a failure when the lock is gone", async () => {
    db.getDigestLock.mockResolvedValue(null);

    await expect(generateDigest(jobFor("digest-1"))).rejects.toThrow(/not.*'generating'/);

    expect(db.writeDigestFailure).not.toHaveBeenCalled();
    expect(model.run).not.toHaveBeenCalled();
  });
});

describe("generateDigest for an owner who never discounts", () => {
  const briefing = (action: string) => ({ data: { ...PARSED_OUTPUT, priority_action: { ...PARSED_OUTPUT.priority_action, action } }, model: "m", usage: {} });

  it("asks once more for another priority action, then sends the briefing without one", async () => {
    db.getBrandProfile.mockResolvedValue({ name: "Mine", pricing_posture: "never_discount" });
    model.run.mockResolvedValue(briefing("Lower your price on the widget."));
    await generateDigest(jobFor("digest-1"));
    expect(model.run).toHaveBeenCalledTimes(2);
    expect(model.run.mock.calls[1][0]).toMatch(/ruled out price cuts/);
    expect(db.writeDigestReady.mock.calls[0][0]).toMatchObject({ headline: "A quiet day.", priorityAction: null });
  });
});
