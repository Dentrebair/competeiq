import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const { GeminiError, geminiJson, geminiSearch, isGeminiConfigured, textOf } = await import("@/lib/gemini");

const answer = (text: string) => ({
  steps: [
    { type: "thought", summary: "thinking" },
    { type: "google_search_call", arguments: { queries: ["x"] } },
    { type: "model_output", content: [{ type: "text", text }] },
  ],
});

const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  process.env.GEMINI_API_KEY = "secret-key";
  delete process.env.GEMINI_MODEL;
});
afterEach(() => vi.unstubAllGlobals());

describe("isGeminiConfigured", () => {
  it("is about the key alone", () => {
    expect(isGeminiConfigured()).toBe(true);
    delete process.env.GEMINI_API_KEY;
    expect(isGeminiConfigured()).toBe(false);
  });
});

describe("geminiSearch", () => {
  it("asks for Google Search grounding and keeps the key out of the URL", async () => {
    const fetchMock = vi.fn(async () => ok(answer("Found three brands.")));
    vi.stubGlobal("fetch", fetchMock);

    expect(await geminiSearch("find competitors")).toBe("Found three brands.");

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://generativelanguage.googleapis.com/v1beta/interactions");
    expect(url).not.toContain("secret-key");
    expect((init.headers as Record<string, string>)["x-goog-api-key"]).toBe("secret-key");
    expect(JSON.parse(init.body as string)).toEqual({
      model: "gemini-3.8-flash",
      input: "find competitors",
      tools: [{ type: "google_search" }],
    });
  });

  it("uses the model named in the environment", async () => {
    process.env.GEMINI_MODEL = "gemini-custom";
    const fetchMock = vi.fn(async () => ok(answer("x")));
    vi.stubGlobal("fetch", fetchMock);

    await geminiSearch("q");

    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).model).toBe("gemini-custom");
  });

  it("joins every text block of the answer, ignoring the thinking and search steps", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        ok({ steps: [{ type: "model_output", content: [{ type: "text", text: "Hello " }, { type: "image" }, { type: "text", text: "world" }] }] }),
      ),
    );
    expect(await geminiSearch("q")).toBe("Hello world");
  });
});

describe("geminiJson", () => {
  it("sends the schema as a JSON response format and parses the reply", async () => {
    const fetchMock = vi.fn(async () => ok(answer('{"candidates":[{"domain":"a.com"}]}')));
    vi.stubGlobal("fetch", fetchMock);
    const schema = { type: "object", properties: {} };

    const result = await geminiJson<{ candidates: { domain: string }[] }>("extract", schema, "You are careful.");

    expect(result.candidates[0].domain).toBe("a.com");
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.response_format).toEqual({ type: "text", mime_type: "application/json", schema });
    expect(body.input).toBe("You are careful.\n\n---\n\nextract");
    expect(body.tools).toBeUndefined();
  });

  it("says so when the reply is not JSON", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ok(answer("sorry, here is prose"))));
    await expect(geminiJson("x", {})).rejects.toThrow(/not valid JSON/);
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
