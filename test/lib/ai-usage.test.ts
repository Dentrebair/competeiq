import { beforeEach, describe, expect, it, vi } from "vitest";

import type { StreamEvent } from "@/lib/gemini";

/** What an owner's AI use is recorded as, and when it is stopped. */

const mocks = vi.hoisted(() => ({ stream: vi.fn(), json: vi.fn(), brand: { current: null as object | null } }));
vi.mock("@/lib/dal", () => ({ getBrand: async () => mocks.brand.current }));
vi.mock("@/lib/gemini", async (original) => ({
  ...(await original<typeof import("@/lib/gemini")>()),
  geminiStream: mocks.stream,
  geminiJsonWithUsage: mocks.json,
}));

const { aiSpendingStop, meteredJson, meteredStream } = await import("@/lib/ai-usage");
const { GeminiError } = await import("@/lib/gemini");

const saved: Record<string, unknown>[] = [];
let spent: { data: number | string | null; error: { message: string } | null };
let saveError: { message: string } | null;
const supabase = {
  rpc: async () => spent,
  from: () => ({ insert: async (row: Record<string, unknown>) => (saved.push(row), { error: saveError }) }),
} as never;

const usage = { input_tokens: 1000, output_tokens: 200, thought_tokens: 300, cached_tokens: 0 };
const done: StreamEvent = { type: "done", usage, truncated: false, model: "gemini-4-carbon" };
const says = (...events: (StreamEvent | Error)[]) =>
  mocks.stream.mockImplementation(async function* () {
    for (const event of events) {
      if (event instanceof Error) throw event;
      yield event;
    }
  });
const read = async (signal?: AbortSignal) => {
  const seen: StreamEvent[] = [];
  for await (const event of meteredStream(supabase, "chat", [{ role: "user", content: "x".repeat(4000) }], { tier: "reasoning", signal })) seen.push(event);
  return seen;
};

beforeEach(() => {
  saved.length = 0;
  spent = { data: 0, error: null };
  saveError = null;
  mocks.brand.current = { id: "b", maxAiUsdPerDay: 3 };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("today's limit", () => {
  it("lets a brand carry on below it, and stops it there", async () => {
    // Postgres sends numeric as text.
    spent.data = "2.99";
    expect(await aiSpendingStop(supabase)).toBeNull();
    spent.data = "3.00";
    expect(await aiSpendingStop(supabase)).toMatchObject({ status: 429, error: expect.stringContaining("about $3") });
  });

  it("starts nothing when it cannot be checked", async () => {
    spent = { data: null, error: { message: "down" } };
    expect(await aiSpendingStop(supabase)).toMatchObject({ status: 500 });
    spent = { data: 0, error: null };
    mocks.brand.current = null;
    expect(await aiSpendingStop(supabase)).toMatchObject({ status: 500 });
  });
});

describe("a streamed answer", () => {
  it("passes through untouched, and is recorded once at its real cost", async () => {
    says({ type: "search" }, { type: "text", text: "hi" }, done);
    expect((await read()).map((e) => e.type)).toEqual(["search", "text", "done"]);
    expect(saved).toEqual([{ kind: "ai", purpose: "chat", model: "gemini-4-carbon", tokens_in: 1000, tokens_out: 500, cost_usd: expect.closeTo(0.005 + 0.01 + 0.014) }]);
  });

  it("is estimated, not free, when it is stopped part way", async () => {
    const reader = new AbortController();
    says({ type: "text", text: "y".repeat(400) }, new GeminiError("stopped"));
    reader.abort();
    await expect(read(reader.signal)).rejects.toThrow("stopped");
    expect(saved).toEqual([expect.objectContaining({ tokens_in: 1000, tokens_out: 2100 })]);
  });

  it("is estimated when the reader walks away from it", async () => {
    says({ type: "text", text: "half" }, done);
    for await (const event of meteredStream(supabase, "analysis", [{ role: "user", content: "q" }], {})) {
      if (event.type === "text") break;
    }
    expect(saved).toEqual([expect.objectContaining({ purpose: "analysis", model: "gemini-3.8-flash" })]);
  });

  it("costs nothing when the request was refused outright", async () => {
    says(new GeminiError("HTTP 400"));
    await expect(read()).rejects.toThrow("HTTP 400");
    expect(saved).toEqual([]);
  });

  it("still reaches the reader when its cost cannot be saved", async () => {
    saveError = { message: "down" };
    says(done);
    expect(await read()).toHaveLength(1);
  });
});

describe("a single answer", () => {
  it("is recorded whether or not it could be used", async () => {
    mocks.json.mockResolvedValueOnce({ data: { ok: 1 }, usage, model: "gemini-3.8-flash" });
    expect(await meteredJson(supabase, "store_reading", "p", {})).toEqual({ ok: 1 });
    mocks.json.mockRejectedValueOnce(Object.assign(new GeminiError("cut off"), { usage }));
    await expect(meteredJson(supabase, "store_reading", "p", {})).rejects.toThrow("cut off");
    mocks.json.mockRejectedValueOnce(new GeminiError("HTTP 500"));
    await expect(meteredJson(supabase, "store_reading", "p", {})).rejects.toThrow("HTTP 500");
    expect(saved).toHaveLength(2);
    expect(saved[1]).toEqual(saved[0]);
  });
});
