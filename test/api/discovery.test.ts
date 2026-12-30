import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DiscoveryFrame } from "@/lib/discovery-frames";

/** The discovery route's contract: who may call it, what it refuses, and what the browser is sent. */

const mocks = vi.hoisted(() => ({
  configured: { current: true },
  authorized: { current: true },
  /** What the brand has spent on AI today, or null when it cannot be read. */
  spent: { current: 0 as number | null },
  run: vi.fn(),
  readDraft: vi.fn(),
  readDescription: vi.fn(),
  saveProfile: vi.fn(),
  profile: { current: { url: "https://mine.example", categories: ["wallets"] } as Record<string, unknown> | null },
}));

vi.mock("@/lib/dal", () => ({
  requireUserOrRespond: async () => (mocks.authorized.current ? null : Response.json({ error: "no" }, { status: 401 })),
  getBrand: async () => ({ id: "brand-1", name: "Mine", maxCompetitors: 2, maxAiUsdPerDay: 3 }),
}));
vi.mock("@/lib/gemini", async (original) => ({ ...(await original<typeof import("@/lib/gemini")>()), isGeminiConfigured: () => mocks.configured.current }));
vi.mock("@/app/actions/onboarding", () => ({
  readStoreDraft: mocks.readDraft,
  readStoreDraftFromDescription: mocks.readDescription,
  saveBrandProfile: mocks.saveProfile,
}));
vi.mock("@/lib/discovery", async (original) => ({
  ...(await original<typeof import("@/lib/discovery")>()),
  runDiscovery: mocks.run,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async () => ({ data: mocks.spent.current, error: mocks.spent.current === null ? { message: "denied" } : null }),
    from: (table: string) => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        limit: () => builder,
        maybeSingle: () => Promise.resolve({ data: table === "brand_profile" ? mocks.profile.current : null, error: null }),
        then: (done: (value: unknown) => unknown) =>
          done({ data: table === "competitors" ? [{ domain: "known.example" }] : [], error: null }),
      };
      return builder;
    },
  }),
}));

const { POST } = await import("@/app/api/discovery/route");

const post = (body: unknown) =>
  POST(new Request("http://x/api/discovery", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

async function frames(response: Response): Promise<DiscoveryFrame[]> {
  const text = await response.text();
  return text.trim().split("\n").filter(Boolean).map((line) => JSON.parse(line));
}

const OUTCOME = { suggestions: [], rejected: [], belowThreshold: 0, strongMatches: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configured.current = true;
  mocks.authorized.current = true;
  mocks.spent.current = 0;
  mocks.profile.current = { url: "https://mine.example", categories: ["wallets"] };
  mocks.run.mockResolvedValue(OUTCOME);
});

describe("POST /api/discovery", () => {
  it("refuses anyone who is not signed in", async () => {
    mocks.authorized.current = false;
    expect((await post({ mode: "profile" })).status).toBe(401);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it.each([[3, 429, "used up"], [null, 500, "Could not check"]])("spends nothing when today's spending is %s", async (spent, status, message) => {
    mocks.spent.current = spent;
    const response = await post({ mode: "profile" });
    expect(response.status).toBe(status);
    expect((await response.json()).error).toContain(message);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("says so plainly when no key is configured", async () => {
    mocks.configured.current = false;
    const response = await post({ mode: "profile" });
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/GEMINI_API_KEY/);
  });

  it.each([
    ["malformed JSON", "{nope"],
    ["an unknown mode", { mode: "x" }],
    ["empty input", { mode: "input", input: "   " }],
    ["alternatives without a site", { mode: "alternatives", name: "A" }],
    ["an over-long description", { mode: "input", input: "word ".repeat(2000) }],
  ])("rejects %s with a 400 before doing any work", async (_label, body) => {
    expect((await post(body)).status).toBe(400);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("streams a final results frame with progress at 100", async () => {
    const response = await post({ mode: "profile" });
    expect(response.headers.get("Content-Type")).toContain("application/x-ndjson");
    const out = await frames(response);
    expect(out.at(-1)).toMatchObject({ type: "results", final: true });
    expect(out.find((f) => f.type === "progress" && f.percent === 100)).toBeTruthy();
  });

  it("forwards what runDiscovery emits, in order, and excludes known domains and the operator's own", async () => {
    mocks.run.mockImplementation(async (input) => {
      input.emit({ type: "activity", text: "Searching the web", tone: "info" });
      return OUTCOME;
    });
    const out = await frames(await post({ mode: "profile" }));
    expect(out[0]).toEqual({ type: "activity", text: "Searching the web", tone: "info" });
    const { excluded, profile } = mocks.run.mock.calls[0][0];
    expect([...excluded]).toEqual(expect.arrayContaining(["known.example", "mine.example"]));
    expect(profile).not.toBeNull();
  });

  it("scores a business with no store yet on what it plans to sell", async () => {
    mocks.profile.current = { url: null, categories: [], target_niche: "cold brew coffee" };
    await frames(await post({ mode: "profile" }));
    expect(mocks.run.mock.calls[0][0].profile.categories).toEqual(["cold brew coffee"]);
  });

  it("runs alternatives unscored, for one round, excluding the failed site", async () => {
    await frames(await post({ mode: "alternatives", name: "Acme", url: "https://acme.example" }));
    const input = mocks.run.mock.calls[0][0];
    expect(input.profile).toBeNull();
    expect(input.maxRounds).toBe(1);
    expect([...input.excluded]).toContain("acme.example");
  });

  it("asks for a store profile first when there is none", async () => {
    mocks.profile.current = null;
    const out = await frames(await post({ mode: "profile" }));
    expect(out).toEqual([{ type: "error", message: expect.stringMatching(/Tell us about your business/) }]);
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("reads and saves the store before searching, in input mode", async () => {
    mocks.readDraft.mockResolvedValue({ ok: true, draft: { categories: ["wallets", "bags"] } });
    mocks.saveProfile.mockResolvedValue({ ok: true });
    const out = await frames(await post({ mode: "input", input: "mine.example" }));
    expect(mocks.saveProfile).toHaveBeenCalledOnce();
    expect(out.some((f) => f.type === "activity" && f.text.includes("wallets, bags"))).toBe(true);
    expect(mocks.run).toHaveBeenCalledOnce();
  });

  it("uses the description reader for a description", async () => {
    mocks.readDescription.mockResolvedValue({ ok: true, draft: { categories: [] } });
    mocks.saveProfile.mockResolvedValue({ ok: true });
    await frames(await post({ mode: "input", input: "We sell handmade leather wallets to commuters" }));
    expect(mocks.readDescription).toHaveBeenCalledOnce();
    expect(mocks.readDraft).not.toHaveBeenCalled();
  });

  it("stops with an error frame, and no search, when the store cannot be read", async () => {
    mocks.readDraft.mockResolvedValue({ ok: false, error: "Could not reach that site." });
    const out = await frames(await post({ mode: "input", input: "mine.example" }));
    expect(out.at(-1)).toEqual({ type: "error", message: "Could not reach that site." });
    expect(mocks.run).not.toHaveBeenCalled();
  });

  it("turns a failed search into an error frame instead of a broken stream", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.run.mockRejectedValue(new Error("Gemini request failed (HTTP 500)"));
    const out = await frames(await post({ mode: "profile" }));
    expect(out.at(-1)).toEqual({ type: "error", message: "The search couldn't be finished. Try again." });
  });

  it("aborts the search when the reader cancels", async () => {
    let signal: AbortSignal | undefined;
    mocks.run.mockImplementation((input) => {
      signal = input.signal;
      return new Promise(() => {});
    });
    const response = await post({ mode: "profile" });
    await vi.waitFor(() => expect(signal).toBeDefined());
    await response.body!.cancel();
    expect(signal!.aborted).toBe(true);
  });
});
