import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  configured: { current: true },
  run: vi.fn(),
  alert: { current: null as Record<string, unknown> | null },
  upserts: [] as Record<string, unknown>[],
  saveError: { current: null as { message: string } | null },
}));

vi.mock("@/lib/dal", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/brand-profile", () => ({ brandContextBlock: async () => "<brand>Mine</brand>\n" }));
vi.mock("@/lib/gemini", () => ({
  isGeminiConfigured: () => mocks.configured.current,
  geminiJsonWithUsage: mocks.run,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        maybeSingle: () => Promise.resolve({ data: table === "alerts" ? mocks.alert.current : null, error: null }),
        upsert: (row: Record<string, unknown>) => {
          mocks.upserts.push(row);
          return builder;
        },
        single: () =>
          Promise.resolve(
            mocks.saveError.current
              ? { data: null, error: mocks.saveError.current }
              : { data: { id: "a1", ...mocks.upserts.at(-1) }, error: null },
          ),
      };
      return builder;
    },
  }),
}));

const { analyzeAlert } = await import("@/app/actions/analysis");

const ALERT = {
  id: 7,
  competitor_name: "Ridge Wallet",
  signal_type: "sku_price_change",
  severity: "high",
  created_at: "2026-10-16T00:00:00Z",
  summary: "Cut the cardholder 28%.",
  impact: null,
  recommended_action: null,
  product_title: "Cardholder",
  previous_price: 125,
  current_price: 90,
  currency: "USD",
  delta_pct: -28,
  ai_available: true,
};

const ANALYSIS = {
  deeper_impact: "It lands on your entry price.",
  alternatives: [
    { approach: "Hold", action: "Keep $98", tradeoff: "Lose some volume" },
    { approach: "Bundle", action: "Add a keyring", tradeoff: "Costs $5 a unit" },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configured.current = true;
  mocks.alert.current = ALERT;
  mocks.upserts.length = 0;
  mocks.saveError.current = null;
  mocks.run.mockResolvedValue({
    data: ANALYSIS,
    model: "gemini-4-argon",
    usage: { input_tokens: 900, output_tokens: 300, thought_tokens: 1300, cached_tokens: 0 },
  });
});

describe("analyzeAlert", () => {
  it("is unavailable, with the right setting named, when no key is set", async () => {
    mocks.configured.current = false;

    const result = await analyzeAlert(7);

    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("GEMINI_API_KEY") });
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("asks the reasoning model at high thinking, with a budget that leaves room after thinking", async () => {
    await analyzeAlert(7);

    const [prompt, schema, options] = mocks.run.mock.calls[0];
    expect(prompt).toContain("Ridge Wallet");
    expect(prompt).toContain("<brand>Mine</brand>");
    expect(schema).toMatchObject({ required: expect.arrayContaining(["deeper_impact", "alternatives"]) });
    expect(options).toMatchObject({ tier: "reasoning", thinking: "high" });
    expect(options.maxOutputTokens).toBeGreaterThanOrEqual(16000);
  });

  it("saves one analysis per alert, with the model and what it cost", async () => {
    const result = await analyzeAlert(7);

    expect(result.ok).toBe(true);
    expect(mocks.upserts).toHaveLength(1);
    expect(mocks.upserts[0]).toMatchObject({
      alert_id: 7,
      deeper_impact: ANALYSIS.deeper_impact,
      alternatives: ANALYSIS.alternatives,
      model: "gemini-4-argon",
      usage: { input_tokens: 900, output_tokens: 300, thought_tokens: 1300, cached_tokens: 0 },
    });
  });

  it("explains a failed call, and saves nothing", async () => {
    mocks.run.mockRejectedValue(new Error("Gemini did not answer within 240 seconds."));

    const result = await analyzeAlert(7);

    expect(result).toMatchObject({ ok: false, error: "Analysis call failed: Gemini did not answer within 240 seconds." });
    expect(mocks.upserts).toHaveLength(0);
  });

  it("refuses an answer in the wrong shape rather than saving an empty analysis", async () => {
    mocks.run.mockResolvedValue({ data: { deeper_impact: 42 }, model: "m", usage: {} });

    const result = await analyzeAlert(7);

    expect(result.ok).toBe(false);
    expect(mocks.upserts).toHaveLength(0);
  });

  it("says when the alert is gone, and when saving fails", async () => {
    mocks.alert.current = null;
    expect(await analyzeAlert(7)).toMatchObject({ ok: false, error: "That alert no longer exists." });

    mocks.alert.current = ALERT;
    mocks.saveError.current = { message: "disk full" };
    expect(await analyzeAlert(7)).toMatchObject({ ok: false, error: expect.stringContaining("could not be saved: disk full") });
  });
});
