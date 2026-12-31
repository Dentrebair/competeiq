import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StreamEvent } from "@/lib/gemini";

/**
 * The analysis route's contract: what the browser sees while it runs, what is
 * saved, and what happens when the model fails or the reader goes away.
 */

const mocks = vi.hoisted(() => ({
  configured: { current: true },
  stream: vi.fn(),
  alert: { current: null as Record<string, unknown> | null },
  saved: [] as Record<string, unknown>[],
  usage: [] as Record<string, unknown>[],
  saveError: { current: null as { message: string } | null },
  authorized: { current: true },
  /** What the brand has spent on AI today, or null when it cannot be read. */
  spent: { current: 0 as number | null },
  posture: { current: null as string | null },
}));

vi.mock("@/lib/dal", () => ({
  requireUserOrRespond: async () => (mocks.authorized.current ? null : Response.json({ error: "no" }, { status: 401 })),
  getBrand: async () => ({ id: "brand-1", name: "Mine", maxCompetitors: 2, maxAiUsdPerDay: 3 }),
}));
vi.mock("@/lib/brand-profile", () => ({
  brandContextBlock: async () => "<brand>Mine</brand>\n",
  readBrandProfile: async () => ({ pricing_posture: mocks.posture.current }),
}));
vi.mock("@/lib/gemini", async (original) => ({
  ...(await original<typeof import("@/lib/gemini")>()),
  isGeminiConfigured: () => mocks.configured.current,
  geminiStream: mocks.stream,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: mocks.spent.current, error: mocks.spent.current === null ? { message: "denied" } : null }),
    from: (table: string) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: () => builder,
        insert: async (row: Record<string, unknown>) => {
          mocks.usage.push(row);
          return { error: null };
        },
        maybeSingle: () => Promise.resolve({ data: table === "alerts" ? mocks.alert.current : null, error: null }),
        upsert: (row: Record<string, unknown>) => {
          mocks.saved.push(row);
          return builder;
        },
        single: () =>
          Promise.resolve(
            mocks.saveError.current
              ? { data: null, error: mocks.saveError.current }
              : { data: { id: "a1", ...mocks.saved.at(-1) }, error: null },
          ),
      };
      return builder;
    },
  }),
}));

const { POST } = await import("@/app/api/analysis/route");

const ALERT = {
  id: 7,
  competitor_name: "Deathwish Coffee",
  signal_type: "promo_discount",
  severity: "high",
  created_at: "2026-10-16T00:00:00Z",
  summary: "50% off Mystery Shirt",
  impact: null,
  recommended_action: null,
  product_title: "Mystery Shirt",
  previous_price: 30,
  current_price: 15,
  currency: "USD",
  delta_pct: -50,
  ai_available: true,
};

const MEANING = { points: ["It lands on your entry price.", "Yours costs $4 more now."] };
const ANALYSIS = {
  alternatives: [
    { approach: "Hold", action: "Keep $98", tradeoff: "Lose some volume" },
    { approach: "Bundle", action: "Add a keyring", tradeoff: "Costs $5 a unit" },
  ],
};

const done = (truncated = false): StreamEvent => ({
  type: "done",
  truncated,
  model: "gemini-4-carbon",
  usage: { input_tokens: 900, output_tokens: 300, thought_tokens: 1300, cached_tokens: 0 },
});

const thinking = (title: string): StreamEvent => ({ type: "thinking", text: `**${title}**\n\nSome reasoning.` });

function modelYields(events: StreamEvent[], then?: Error) {
  mocks.stream.mockImplementation(async function* () {
    for (const event of events) yield event;
    if (then) throw then;
  });
}

const json = (value: unknown): StreamEvent[] => {
  const text = JSON.stringify(value);
  return [
    { type: "text", text: text.slice(0, 20) },
    { type: "text", text: text.slice(20) },
  ];
};

const ask = (body: Record<string, unknown> = { alertId: 7, part: "options" }, raw?: string) =>
  POST(new Request("https://app.example/api/analysis", { method: "POST", body: raw ?? JSON.stringify(body) }));

const frames = async (response: Response) =>
  (await response.text()).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Record<string, unknown>);

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configured.current = true;
  mocks.authorized.current = true;
  mocks.spent.current = 0;
  mocks.alert.current = ALERT;
  mocks.saved.length = 0;
  mocks.usage.length = 0;
  mocks.saveError.current = null;
  mocks.posture.current = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("analysis route: before the model", () => {
  it("is unavailable, naming the setting, without a key", async () => {
    mocks.configured.current = false;
    const response = await ask();
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).toContain("GEMINI_API_KEY");
    expect(mocks.stream).not.toHaveBeenCalled();
  });

  it.each([[3, 429, "used up"], [null, 500, "Could not check"]])("spends nothing when today's spending is %s", async (spent, status, message) => {
    mocks.spent.current = spent;
    const response = await ask();
    expect(response.status).toBe(status);
    expect((await response.json()).error).toContain(message);
    expect(mocks.stream).not.toHaveBeenCalled();
  });

  it("refuses an unauthenticated caller", async () => {
    mocks.authorized.current = false;
    expect((await ask()).status).toBe(401);
    expect(mocks.stream).not.toHaveBeenCalled();
  });

  it.each([
    ["malformed JSON", {}, "nope", 400],
    ["no alert id", { part: "meaning" }, undefined, 400],
    ["a non-numeric id", { part: "meaning", alertId: "7" }, undefined, 400],
    ["a negative id", { part: "meaning", alertId: -3 }, undefined, 400],
    ["a fractional id", { part: "meaning", alertId: 1.5 }, undefined, 400],
    ["not saying what to write", { alertId: 7 }, undefined, 400],
    ["asking for something there is not", { alertId: 7, part: "everything" }, undefined, 400],
  ])("rejects %s", async (_label, body, raw, status) => {
    expect((await ask(body, raw as string | undefined)).status).toBe(status);
    expect(mocks.stream).not.toHaveBeenCalled();
  });

  it("says when the alert is gone", async () => {
    mocks.alert.current = null;
    expect((await ask()).status).toBe(404);
    expect(mocks.stream).not.toHaveBeenCalled();
  });
});

describe("analysis route: streaming", () => {
  it("reports each reasoning step as it is reached, then the writing, then the saved analysis", async () => {
    modelYields([
      thinking("Analyzing the Deal"),
      thinking("Evaluating the Options"),
      ...json(ANALYSIS),
      done(),
    ]);

    const response = await ask();
    const sent = await frames(response);

    expect(response.headers.get("content-type")).toContain("ndjson");
    expect(sent.map((f) => f.type)).toEqual(["phase", "phase", "writing", "done"]);
    expect(sent[0]).toEqual({ type: "phase", title: "Analyzing the Deal" });
    expect(sent[1]).toEqual({ type: "phase", title: "Evaluating the Options" });
    expect(sent[3]).toMatchObject({ type: "done", analysis: { alert_id: 7, alternatives: ANALYSIS.alternatives } });
  });

  it("counts what it cost towards the brand's day", async () => {
    modelYields([...json(ANALYSIS), done()]);
    await frames(await ask());
    expect(mocks.usage).toEqual([expect.objectContaining({ kind: "ai", purpose: "analysis", model: "gemini-4-carbon", tokens_in: 900, tokens_out: 1600 })]);
  });

  it("saves one analysis per alert with the model and what it cost", async () => {
    modelYields([...json(ANALYSIS), done()]);

    await (await ask()).text();

    expect(mocks.saved).toEqual([
      {
        alert_id: 7,
        alternatives: ANALYSIS.alternatives,
        model: "gemini-4-carbon",
        usage: { input_tokens: 900, output_tokens: 300, thought_tokens: 1300, cached_tokens: 0 },
      },
    ]);
  });

  it("writes only what was asked for, and leaves what is saved of the other alone", async () => {
    modelYields([...json(MEANING), done()]);
    await (await ask({ alertId: 7, part: "meaning" })).text();
    expect(mocks.saved[0]).toMatchObject({ alert_id: 7, deeper_impact: MEANING.points.join("\n") });
    expect(mocks.saved[0]).not.toHaveProperty("alternatives");
    const [turns, options] = mocks.stream.mock.calls[0];
    expect(options.schema).toMatchObject({ required: ["points"] });
    expect(turns[0].content).toContain("Say what this means for the brand.");
  });

  it("does not repeat a step the model repeats, and skips summaries with no title", async () => {
    modelYields([
      thinking("Analyzing the Deal"),
      { type: "thinking", text: "A continuation chunk with no title." },
      thinking("Analyzing the Deal"),
      thinking("Weighing a Bundle"),
      ...json(ANALYSIS),
      done(),
    ]);

    const phases = (await frames(await ask())).filter((f) => f.type === "phase").map((f) => f.title);

    expect(phases).toEqual(["Analyzing the Deal", "Weighing a Bundle"]);
  });

  it("asks the reasoning model for structured JSON, grounded in the alert and the brand", async () => {
    modelYields([...json(ANALYSIS), done()]);

    await (await ask()).text();

    const [turns, options] = mocks.stream.mock.calls[0];
    expect(turns).toHaveLength(1);
    expect(turns[0].content).toContain("Deathwish Coffee");
    expect(turns[0].content).toContain("<brand>Mine</brand>");
    expect(options).toMatchObject({ tier: "reasoning", thinking: "low" });
    expect(options.schema).toMatchObject({ required: ["alternatives"] });
    expect(options.system).toContain("You advise the owner of one ecommerce brand");
  });

  it.each([
    ["an answer that was cut off", [...json(ANALYSIS), done(true)], /cut off/],
    ["an answer in the wrong shape", [{ type: "text", text: '{"alternatives":42}' } as StreamEvent, done()], /expected shape/],
    ["prose instead of JSON", [{ type: "text", text: "Here is my analysis." } as StreamEvent, done()], /expected shape/],
    ["a stream that never says it finished", [...json(ANALYSIS)], /cut off/],
  ])("ends in an error, saving nothing, for %s", async (_label, events, message) => {
    modelYields(events as StreamEvent[]);

    const sent = await frames(await ask());

    expect(sent.at(-1)).toMatchObject({ type: "error", message: expect.stringMatching(message) });
    expect(mocks.saved).toHaveLength(0);
  });

  it("reports the model's failure plainly, mid-reasoning", async () => {
    modelYields([thinking("Analyzing the Deal")], new Error("Gemini stopped the reply: quota exceeded"));

    const sent = await frames(await ask());

    expect(sent).toContainEqual({ type: "error", message: "The AI service is busy. Try again in a few minutes." });
    expect(mocks.saved).toHaveLength(0);
  });

  it("says when it generated the analysis but could not save it", async () => {
    modelYields([...json(ANALYSIS), done()]);
    mocks.saveError.current = { message: "permission denied for table alert_analyses" };

    const sent = await frames(await ask());

    expect(sent.at(-1)).toMatchObject({
      type: "error",
      message: "You don't have permission to do that.",
    });
  });

  it("stops the upstream request when the reader goes away, and saves nothing", async () => {
    let signal: AbortSignal | undefined;
    mocks.stream.mockImplementation(async function* (_turns: unknown, options: { signal: AbortSignal }) {
      signal = options.signal;
      yield thinking("Analyzing the Deal");
      await new Promise<void>((resolve) => options.signal.addEventListener("abort", () => resolve(), { once: true }));
      throw new Error("aborted");
    });

    const response = await ask();
    const reader = response.body!.getReader();
    await reader.read(); // the first step
    await reader.cancel();

    await vi.waitFor(() => expect(signal?.aborted).toBe(true));
    expect(mocks.saved).toHaveLength(0);
  });
});

describe("analysis route: an owner who never discounts", () => {
  const match = { approach: "Match on price", action: "Drop to $15", tradeoff: "Margin" };

  it("leaves out an option that cuts the price, and keeps the other", async () => {
    mocks.posture.current = "never_discount";
    modelYields([...json({ ...ANALYSIS, alternatives: [match, ANALYSIS.alternatives[1]] }), done()]);
    await frames(await ask());
    expect(mocks.saved[0].alternatives).toEqual([ANALYSIS.alternatives[1]]);
  });

  it("saves nothing, and says why, when every option was a price cut", async () => {
    mocks.posture.current = "never_discount";
    modelYields([...json({ ...ANALYSIS, alternatives: [match] }), done()]);
    expect((await frames(await ask())).at(-1)).toMatchObject({ type: "error", message: expect.stringContaining("goes against what you set in Store setup") });
    expect(mocks.saved).toHaveLength(0);
  });

  it("keeps both for an owner who will match a price", async () => {
    mocks.posture.current = "competitive_match";
    modelYields([...json({ ...ANALYSIS, alternatives: [match, ANALYSIS.alternatives[1]] }), done()]);
    await frames(await ask());
    expect(mocks.saved[0].alternatives).toHaveLength(2);
  });
});
