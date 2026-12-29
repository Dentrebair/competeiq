import { EMPTY_MERCHANT_PROFILE } from "@/lib/merchant-profile";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DiscoveryFrame } from "@/lib/discovery-frames";

/**
 * The discovery loop: search, prove each candidate is a monitorable store, score it,
 * drop what scores too low, save each round, and top up until there are enough
 * strong matches. Model, network and database are faked.
 */

const mocks = vi.hoisted(() => ({
  stream: vi.fn(),
  readStore: vi.fn(),
  checkShopifyCompat: vi.fn(),
  stored: new Map<string, Record<string, unknown>>(),
  upsertOptions: undefined as Record<string, unknown> | undefined,
  usage: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/dal", () => ({ getBrand: async () => ({ id: "brand-1", maxAiUsdPerDay: 3 }) }));
vi.mock("@/lib/gemini", async (original) => ({
  ...(await original<typeof import("@/lib/gemini")>()),
  geminiStream: mocks.stream,
}));
vi.mock("@/lib/store-reader", async (original) => ({
  ...(await original<typeof import("@/lib/store-reader")>()),
  readStore: mocks.readStore,
}));
vi.mock("@/lib/store-compat", () => ({ checkShopifyCompat: mocks.checkShopifyCompat }));

const { runDiscovery, parseCandidates, profileBrief } = await import("@/lib/discovery");
const { createProgress } = await import("@/lib/discovery-progress");

const supabase = {
  from: (table: string) => {
    if (table === "usage_log") return { insert: async (row: Record<string, unknown>) => { mocks.usage.push(row); return { error: null }; } };
    let max = Infinity;
    const builder: Record<string, unknown> = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      limit: (n: number) => {
        max = n;
        return builder;
      },
      then: (done: (value: unknown) => unknown) => {
        const open = [...mocks.stored.values()]
          .filter((row) => row.status === "suggested")
          .sort((a, b) => ((b.match_score as number) ?? -1) - ((a.match_score as number) ?? -1));
        return done({ data: open.slice(0, max), error: null });
      },
      upsert: (rows: Record<string, unknown>[], options?: Record<string, unknown>) => {
        mocks.upsertOptions = options;
        const withIds = rows.map((row): Record<string, unknown> => ({ ...row, id: `id-${row.domain}` }));
        for (const row of withIds) mocks.stored.set(row.domain as string, row);
        return { select: () => Promise.resolve({ data: withIds, error: null }) };
      },
    };
    return builder;
  },
} as never;

const PROFILE = {
  url: "https://mine.example",
  categories: ["wallets", "cardholders"],
  price_min: 40,
  price_max: 140,
  currency: "USD",
  name: "Mine",
  platform: "shopify",
  catalogue_source: "confirmed",
} as never;

interface Spec {
  domain: string;
  fit?: string;
  shopify?: boolean;
  blocked?: string;
  categories?: string[];
}

function roundsOf(...rounds: Spec[][]) {
  let round = 0;
  mocks.stream.mockImplementation(async function* () {
    const list = rounds[round++] ?? [];
    yield { type: "search" };
    yield {
      type: "text",
      text: JSON.stringify({
        candidates: list.map((c) => ({ domain: c.domain, name: c.domain, rationale: `why ${c.domain}`, fit: c.fit ?? "good" })),
      }),
    };
    yield { type: "done", usage: {}, truncated: false, model: "m" };
  });

  const specs = new Map(rounds.flat().map((c) => [c.domain, c]));
  mocks.readStore.mockImplementation(async (domain: string) => {
    const spec = specs.get(domain)!;
    if (spec.shopify === false) return { reachable: true, platform: "woocommerce", source: "confirmed", note: "", url: `https://${domain}`, domain, categories: [], sampleTitles: [] };
    return {
      reachable: true,
      platform: "shopify",
      source: "confirmed",
      note: "",
      url: `https://${domain}`,
      domain,
      name: domain,
      currency: "USD",
      productCount: 50,
      priceMin: 45,
      priceMax: 130,
      categories: spec.categories ?? ["wallets", "cardholders"],
      sampleTitles: [],
    };
  });
  mocks.checkShopifyCompat.mockImplementation(async (origin: string) => {
    const spec = specs.get(origin.replace("https://", ""))!;
    if (spec.blocked) return { status: "blocked", reasons: [spec.blocked], evidence: null, checkedAt: "t" };
    return { status: "ok", reasons: [], evidence: null, checkedAt: "t" };
  });
}

function run(overrides: { profile?: unknown; maxRounds?: number; signal?: AbortSignal } = {}) {
  const frames: DiscoveryFrame[] = [];
  const outcome = runDiscovery({
    supabase,
    profile: ("profile" in overrides ? overrides.profile : PROFILE) as never,
    promptFor: () => "prompt",
    excluded: new Set(),
    maxRounds: overrides.maxRounds ?? 3,
    progress: createProgress({ profile: false, rounds: overrides.maxRounds ?? 3 }),
    signal: overrides.signal,
    emit: (frame) => frames.push(frame),
  });
  return { frames, outcome };
}

const strong = (n: number): Spec[] => Array.from({ length: n }, (_, i) => ({ domain: `strong${i}.example`, fit: "strong" }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.stored.clear();
});

describe("profileBrief", () => {
  it("includes operator-provided priorities and business context", () => {
    expect(
      profileBrief({
        id: "brand-1",
        ...EMPTY_MERCHANT_PROFILE,
        target_niche: "Slim leather wallets",
        singleton: true,
        url: "https://mine.example",
        name: "Mine",
        platform: "shopify",
        catalogue_source: "confirmed",
        categories: ["widgets"],
        product_count: null,
        price_min: null,
        price_max: null,
        currency: null,
        audience: null,
        positioning: null,
        priorities: "Protect premium positioning",
        notes: "Most customers buy bundles",
        margin_limits: null,
        stock_constraints: null,
        target_customer: null,
        last_read_at: null,
        created_at: "",
        updated_at: "",
      }),
    ).toContain("Business priorities: Protect premium positioning\nAdditional business context: Most customers buy bundles");
  });
});

describe("runDiscovery", () => {
  beforeEach(() => { mocks.usage.length = 0; });

  it("keeps monitorable stores, rejects the rest with a reason, and sets weak ones aside", async () => {
    roundsOf([
      { domain: "close.example", fit: "strong" },
      { domain: "woo.example", shopify: false },
      { domain: "blocked.example", blocked: "Blocks automated access." },
      { domain: "far.example", fit: "none", categories: ["kayaks"] },
      { domain: "close2.example", fit: "strong" },
      { domain: "close3.example", fit: "strong" },
    ]);
    const { outcome } = run();
    const result = await outcome;

    expect(result.suggestions.map((s) => s.domain)).toEqual(expect.arrayContaining(["close.example"]));
    expect(result.suggestions.map((s) => s.domain)).not.toContain("woo.example");
    expect(result.rejected.map((r) => r.domain).sort()).toEqual(["blocked.example", "woo.example"]);
    expect(result.rejected.find((r) => r.domain === "blocked.example")?.reason).toBe("Blocks automated access.");
    expect(result.belowThreshold).toBe(1);
  });

  it("saves each round, ignoring duplicates rather than updating them", async () => {
    roundsOf(strong(3));
    await run().outcome;
    expect(mocks.stored.size).toBe(3);
    expect(mocks.upsertOptions).toEqual({ onConflict: "brand_id,domain", ignoreDuplicates: true });
  });

  it("emits interim results after each round, and progress that never goes backwards", async () => {
    roundsOf(strong(1), strong(1).map((s) => ({ ...s, domain: "b.example" })), []);
    const { frames, outcome } = run();
    await outcome;

    const results = frames.filter((f) => f.type === "results");
    expect(results.length).toBeGreaterThanOrEqual(2);
    expect(results.every((f) => f.type === "results" && !f.final)).toBe(true);

    const percents = frames.flatMap((f) => (f.type === "progress" ? [f.percent] : []));
    expect(percents.length).toBeGreaterThan(3);
    expect([...percents].sort((a, b) => a - b)).toEqual(percents);
    expect(Math.max(...percents)).toBeLessThan(100);
  });

  it("reports each store it checked in the activity log", async () => {
    roundsOf([{ domain: "close.example", fit: "strong" }, { domain: "woo.example", shopify: false }]);
    const { frames, outcome } = run();
    await outcome;
    const lines = frames.flatMap((f) => (f.type === "activity" ? [f.text] : []));
    expect(lines.some((l) => l.startsWith("close.example: a Shopify store"))).toBe(true);
    expect(lines.some((l) => l.startsWith("woo.example:"))).toBe(true);
  });

  it("stops as soon as it has three strong matches, without another search", async () => {
    roundsOf(strong(3), strong(3).map((s) => ({ ...s, domain: `later-${s.domain}` })));
    const result = await run().outcome;
    expect(mocks.stream).toHaveBeenCalledTimes(1);
    expect(result.strongMatches).toBeGreaterThanOrEqual(3);
  });

  it("keeps searching when there are too few strong matches, up to the round limit", async () => {
    roundsOf(
      [{ domain: "a.example", fit: "strong" }],
      [{ domain: "b.example", fit: "strong" }],
      [{ domain: "c.example", fit: "strong" }],
      [{ domain: "d.example", fit: "strong" }],
    );
    await run({ maxRounds: 3 }).outcome;
    expect(mocks.stream).toHaveBeenCalledTimes(3);
  });

  it("stops searching when the model has nothing new", async () => {
    roundsOf([{ domain: "a.example", fit: "strong" }], []);
    await run().outcome;
    expect(mocks.stream).toHaveBeenCalledTimes(2);
  });

  it("never proposes a domain it has already seen", async () => {
    roundsOf([{ domain: "a.example", fit: "strong" }], [{ domain: "a.example", fit: "strong" }]);
    await run().outcome;
    expect(mocks.stored.size).toBe(1);
  });

  it("leaves alternatives unscored and unfiltered", async () => {
    roundsOf([{ domain: "alt.example" }]);
    const result = await run({ profile: null, maxRounds: 1 }).outcome;
    expect(result.strongMatches).toBeNull();
    expect(result.suggestions[0]).toMatchObject({ domain: "alt.example", match_score: null, status: "suggested" });
  });

  it("fails when the first search fails, but keeps earlier rounds if a later one does", async () => {
    mocks.stream.mockImplementation(async function* () {
      throw new Error("boom");
    });
    await expect(run().outcome).rejects.toThrow("boom");

    roundsOf([{ domain: "a.example", fit: "strong" }]);
    let calls = 0;
    const good = mocks.stream.getMockImplementation()!;
    mocks.stream.mockImplementation((...args: unknown[]) => {
      if (calls++ === 0) return good(...args);
      return (async function* () {
        throw new Error("later failure");
      })();
    });
    const result = await run().outcome;
    expect(result.suggestions.map((s) => s.domain)).toEqual(["a.example"]);
  });

  it("treats a truncated search as a failure instead of reading half an answer", async () => {
    mocks.stream.mockImplementation(async function* () {
      yield { type: "text", text: '{"candidates":[' };
      yield { type: "done", usage: {}, truncated: true, model: "m" };
    });
    await expect(run().outcome).rejects.toThrow(/ran out of room/);
  });

  it("stops without searching when already aborted", async () => {
    roundsOf(strong(3));
    const controller = new AbortController();
    controller.abort();
    const result = await run({ signal: controller.signal }).outcome;
    expect(mocks.stream).not.toHaveBeenCalled();
    expect(result.suggestions).toEqual([]);
  });
});

describe("parseCandidates", () => {
  it("reads candidates and skips malformed entries", () => {
    const parsed = parseCandidates(JSON.stringify({ candidates: [{ domain: "https://www.a.com/x", name: "A", rationale: "r", fit: "good" }, null, { name: "no domain" }, { domain: 5 }] }));
    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ name: "A", rationale: "r", fit: "good" });
  });

  it("rejects text that is not JSON or has no list", () => {
    expect(() => parseCandidates("nope")).toThrow(/not valid JSON/);
    expect(() => parseCandidates("{}")).toThrow(/no list of competitors/);
  });
});
