import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  GeminiError,
  geminiJson,
  geminiJsonWithUsage,
  geminiSearch,
  geminiStream,
  isGeminiConfigured,
  modelFor,
  textOf,
  thoughtTitle,
  usageOf,
  type StreamEvent,
} from "@/lib/gemini";

const answer = (text: string, extra: Record<string, unknown> = {}) => ({
  status: "completed",
  usage: { total_input_tokens: 40, total_output_tokens: 12, total_thought_tokens: 300, total_cached_tokens: 5 },
  steps: [
    { type: "thought", summary: "thinking" },
    { type: "google_search_call", arguments: { queries: ["x"] } },
    { type: "model_output", content: [{ type: "text", text }] },
  ],
  ...extra,
});

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

const sent = (fetchMock: ReturnType<typeof vi.fn>, call = 0) => {
  const [url, init] = fetchMock.mock.calls[call] as unknown as [string, RequestInit];
  return { url, init, body: JSON.parse(init.body as string) as Record<string, unknown> };
};

beforeEach(() => {
  process.env.GEMINI_API_KEY = "secret-key";
  delete process.env.GEMINI_MODEL;
  delete process.env.GEMINI_REASONING_MODEL;
});
afterEach(() => vi.unstubAllGlobals());

describe("configuration", () => {
  it("is configured by the key alone", () => {
    expect(isGeminiConfigured()).toBe(true);
    delete process.env.GEMINI_API_KEY;
    expect(isGeminiConfigured()).toBe(false);
  });

  it("has a default model per tier, each overridable from the environment", () => {
    expect(modelFor("standard")).toBe("gemini-3.8-flash");
    expect(modelFor("reasoning")).toBe("gemini-4-argon");
    process.env.GEMINI_MODEL = "custom-standard";
    process.env.GEMINI_REASONING_MODEL = "custom-reasoning";
    expect(modelFor("standard")).toBe("custom-standard");
    expect(modelFor("reasoning")).toBe("custom-reasoning");
  });
});

describe("geminiSearch", () => {
  it("asks for Google Search grounding and keeps the key out of the URL", async () => {
    const fetchMock = vi.fn(async () => ok(answer("Found three brands.")));
    vi.stubGlobal("fetch", fetchMock);

    expect(await geminiSearch("find competitors")).toBe("Found three brands.");

    const { url, init, body } = sent(fetchMock);
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(url).not.toContain("secret-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key");
    expect(body).toEqual({ model: "gemini-3.8-flash", input: "find competitors", tools: [{ type: "google_search" }] });
  });

  it("joins every text block, ignoring thinking and search steps", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        ok({ steps: [{ type: "model_output", content: [{ type: "text", text: "Hello " }, { type: "image" }, { type: "text", text: "world" }] }] }),
      ),
    );
    expect(await geminiSearch("q")).toBe("Hello world");
  });
});

describe("geminiJson and geminiJsonWithUsage", () => {
  const schema = { type: "object", properties: {} };

  it("sends the schema as a JSON response format, with system, tier and thinking applied", async () => {
    const fetchMock = vi.fn(async () => ok(answer('{"headline":"h"}')));
    vi.stubGlobal("fetch", fetchMock);

    await geminiJson("extract", schema, { tier: "reasoning", system: "Be careful.", thinking: "high", maxOutputTokens: 9000 });

    const { body } = sent(fetchMock);
    expect(body).toEqual({
      model: "gemini-4-argon",
      input: "extract",
      system_instruction: "Be careful.",
      generation_config: { max_output_tokens: 9000, thinking_level: "high" },
      response_format: { type: "text", mime_type: "application/json", schema },
    });
  });

  it("omits generation settings that were not asked for", async () => {
    const fetchMock = vi.fn(async () => ok(answer("{}")));
    vi.stubGlobal("fetch", fetchMock);

    await geminiJson("x", schema);

    const { body } = sent(fetchMock);
    expect(body.generation_config).toBeUndefined();
    expect(body.system_instruction).toBeUndefined();
  });

  it("returns what the call cost, with thinking kept apart from the answer, and the model that answered", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(answer('{"a":1}'))));

    const result = await geminiJsonWithUsage<{ a: number }>("x", schema, { tier: "reasoning" });

    expect(result.data).toEqual({ a: 1 });
    expect(result.model).toBe("gemini-4-argon");
    expect(result.usage).toEqual({ input_tokens: 40, output_tokens: 12, thought_tokens: 300, cached_tokens: 5 });
  });

  it("treats a cut-off answer as an error rather than parsing a fragment", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(answer('{"a":', { status: "incomplete" }))));
    await expect(geminiJson("x", schema)).rejects.toThrow(/cut off/);
  });

  it("says so when the reply is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(answer("sorry, here is prose"))));
    await expect(geminiJson("x", schema)).rejects.toThrow(/not valid JSON/);
  });
});

describe("thoughtTitle", () => {
  it("reads the bold title a reasoning summary opens with", () => {
    expect(thoughtTitle("**Evaluating Potential Moves**\n\nI've quantified the impact of a price match.")).toBe("Evaluating Potential Moves");
    expect(thoughtTitle("  **Analyzing the Deal**\n\nText")).toBe("Analyzing the Deal");
  });

  it("returns null for a continuation chunk with no title, so it is not shown as a step", () => {
    expect(thoughtTitle("Dropping to $90 cuts profit per unit to $42.")).toBeNull();
    expect(thoughtTitle("")).toBeNull();
    expect(thoughtTitle("Some text **not at the start** of the chunk")).toBeNull();
    expect(thoughtTitle("****")).toBeNull();
  });
});

describe("usageOf", () => {
  it("maps Gemini's totals into the product's shape, and zeroes what is absent", () => {
    expect(usageOf(answer("x"))).toEqual({ input_tokens: 40, output_tokens: 12, thought_tokens: 300, cached_tokens: 5 });
    expect(usageOf({})).toEqual({ input_tokens: 0, output_tokens: 0, thought_tokens: 0, cached_tokens: 0 });
    expect(usageOf(undefined)).toEqual({ input_tokens: 0, output_tokens: 0, thought_tokens: 0, cached_tokens: 0 });
  });
});

describe("failures", () => {
  it("surfaces Google's own message on an HTTP error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "API key not valid" } }), { status: 400 })),
    );
    await expect(geminiSearch("q")).rejects.toThrow("Gemini request failed (HTTP 400): API key not valid");
  });

  it("never echoes the key in an error", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("secret-key leaked?", { status: 500 })));
    await expect(geminiSearch("q")).rejects.not.toThrow(/secret-key/);
  });

  it("explains a network failure and a missing key", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNRESET"); }));
    await expect(geminiSearch("q")).rejects.toThrow(/Could not reach Gemini: ECONNRESET/);

    delete process.env.GEMINI_API_KEY;
    await expect(geminiSearch("q")).rejects.toThrow("GEMINI_API_KEY is not set.");
  });

  it("describes a response shape it does not recognise instead of guessing", () => {
    expect(() => textOf({ outputs: [] })).toThrow(/no steps \(top-level fields: outputs\)/);
    expect(() => textOf(answer(""))).toThrow(GeminiError);
    expect(() => textOf({ steps: [{ type: "thought" }] })).toThrow("Gemini returned no text.");
  });
});

/** An SSE body delivered in the given chunks, which may split a line anywhere. */
function sse(chunks: string[], status = 200) {
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status, headers: { "content-type": "text/event-stream" } });
}

const frame = (event: Record<string, unknown>) => `event: ${String(event.event_type)}\ndata: ${JSON.stringify(event)}\n\n`;
const textDelta = (text: string) => frame({ event_type: "step.delta", index: 1, delta: { type: "text", text } });
const thought = (text: string) =>
  frame({ event_type: "step.delta", index: 0, delta: { type: "thought_summary", content: { type: "text", text } } });
const completed = (status = "completed") =>
  frame({
    event_type: "interaction.completed",
    interaction: { status, usage: { total_input_tokens: 10, total_output_tokens: 7, total_thought_tokens: 90, total_cached_tokens: 0 } },
  });

async function collect(stream: AsyncGenerator<StreamEvent>) {
  const events: StreamEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

describe("geminiStream", () => {
  const turns = [
    { role: "user" as const, content: "Should I match the price?" },
    { role: "assistant" as const, content: "Depends on your margin." },
    { role: "user" as const, content: "It is 49%." },
  ];

  it("sends the conversation as steps, with thought summaries requested", async () => {
    const fetchMock = vi.fn(async () => sse([completed()]));
    vi.stubGlobal("fetch", fetchMock);

    await collect(geminiStream(turns, { tier: "reasoning", system: "Be brief.", thinking: "medium", maxOutputTokens: 12000 }));

    const { body } = sent(fetchMock);
    expect(body).toMatchObject({
      model: "gemini-4-argon",
      stream: true,
      system_instruction: "Be brief.",
      generation_config: { max_output_tokens: 12000, thinking_level: "medium", thinking_summaries: "auto" },
    });
    expect(body.input).toEqual([
      { type: "user_input", content: [{ type: "text", text: "Should I match the price?" }] },
      { type: "model_output", content: [{ type: "text", text: "Depends on your margin." }] },
      { type: "user_input", content: [{ type: "text", text: "It is 49%." }] },
    ]);
  });

  it("yields thinking, then text, then a done event carrying usage", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([thought("Weighing margins. "), textDelta("Hold "), textDelta("your price."), completed()])));

    const events = await collect(geminiStream(turns));

    expect(events).toEqual([
      { type: "thinking", text: "Weighing margins. " },
      { type: "text", text: "Hold " },
      { type: "text", text: "your price." },
      { type: "done", truncated: false, model: "gemini-3.8-flash", usage: { input_tokens: 10, output_tokens: 7, thought_tokens: 90, cached_tokens: 0 } },
    ]);
  });

  it("reassembles events that arrive split across network chunks", async () => {
    const whole = textDelta("split across reads") + completed();
    const cut = [whole.slice(0, 17), whole.slice(17, 61), whole.slice(61)];
    vi.stubGlobal("fetch", vi.fn(async () => sse(cut)));

    const events = await collect(geminiStream(turns));

    expect(events.filter((e) => e.type === "text")).toEqual([{ type: "text", text: "split across reads" }]);
    expect(events.at(-1)?.type).toBe("done");
  });

  it("flags a reply that was cut short", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([textDelta("half an ans"), completed("incomplete")])));

    const done = (await collect(geminiStream(turns))).at(-1);

    expect(done).toMatchObject({ type: "done", truncated: true });
  });

  it("raises Google's own message when the stream reports an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => sse([textDelta("partial"), frame({ event_type: "error", error: { message: "quota exceeded" } })])),
    );

    await expect(collect(geminiStream(turns))).rejects.toThrow("Gemini stopped the reply: quota exceeded");
  });

  it("fails loudly when the stream ends without finishing", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => sse([textDelta("partial")])));
    await expect(collect(geminiStream(turns))).rejects.toThrow(/ended unexpectedly/);
  });

  it("reports an HTTP error before any stream starts, without leaking the key", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "model not found" } }), { status: 404 })),
    );
    const failure = collect(geminiStream(turns));
    await expect(failure).rejects.toThrow("Gemini request failed (HTTP 404): model not found");
    await expect(collect(geminiStream(turns))).rejects.not.toThrow(/secret-key/);
  });

  it("can stream structured JSON, with reasoning summaries ahead of it", async () => {
    const fetchMock = vi.fn(async () => sse([completed()]));
    vi.stubGlobal("fetch", fetchMock);
    const schema = { type: "object", properties: {} };

    await collect(geminiStream(turns, { tier: "reasoning", thinking: "high", schema }));

    const { body } = sent(fetchMock);
    expect(body.response_format).toEqual({ type: "text", mime_type: "application/json", schema });
    expect(body.generation_config).toMatchObject({ thinking_level: "high", thinking_summaries: "auto" });
  });

  it("can search the web and answer in structure in the same call, reporting each search as it runs", async () => {
    const searchStart = (id: string) => frame({ event_type: "step.start", index: 1, step: { type: "google_search_call", id } });
    const fetchMock = vi.fn(async () =>
      sse([thought("Exploring niches."), searchStart("c1"), searchStart("c2"), textDelta('{"candidates":[]}'), completed()]),
    );
    vi.stubGlobal("fetch", fetchMock);
    const schema = { type: "object", properties: {} };

    const events = await collect(geminiStream(turns, { search: true, schema }));

    const { body } = sent(fetchMock);
    expect(body.tools).toEqual([{ type: "google_search" }]);
    expect(body.response_format).toEqual({ type: "text", mime_type: "application/json", schema });
    expect(events.filter((e) => e.type === "search")).toHaveLength(2);
    expect(events.map((e) => e.type)).toEqual(["thinking", "search", "search", "text", "done"]);
  });

  it("does not report a search for any other step, and sends no tools unless asked", async () => {
    const fetchMock = vi.fn(async () => sse([frame({ event_type: "step.start", step: { type: "thought" } }), completed()]));
    vi.stubGlobal("fetch", fetchMock);

    const events = await collect(geminiStream(turns));

    expect(events.some((e) => e.type === "search")).toBe(false);
    expect(sent(fetchMock).body.tools).toBeUndefined();
  });

  it("sends no response format for an ordinary chat stream", async () => {
    const fetchMock = vi.fn(async () => sse([completed()]));
    vi.stubGlobal("fetch", fetchMock);

    await collect(geminiStream(turns));

    expect(sent(fetchMock).body.response_format).toBeUndefined();
  });

  it("hands the caller's abort signal to the request, so a closed panel stops the spend", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      return sse([completed()]);
    });
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();

    await collect(geminiStream(turns, { signal: controller.signal }));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
