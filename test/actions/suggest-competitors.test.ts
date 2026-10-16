import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The discovery loop: propose, prove each is a monitorable store, score it
 * against the operator's brand, drop what scores too low, and top up with
 * further searches. Model, network and database are all faked.
 */

const mocks = vi.hoisted(() => ({
  create: vi.fn(),
  readStore: vi.fn(),
  checkShopifyCompat: vi.fn(),
  profile: { current: null as unknown },
  upserted: [] as Record<string, unknown>[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/dal", () => ({ requireUser: vi.fn() }));
vi.mock("@/app/actions/competitors", () => ({ addCompetitor: vi.fn() }));
vi.mock("@/lib/anthropic", () => ({
  ANALYSIS_MODEL: "test-model",
  anthropic: () => ({ messages: { create: mocks.create } }),
  isAnthropicConfigured: () => true,
  textFromMessage: (message: { text: string }) => ({ ok: true, text: message.text }),
}));
vi.mock("@/lib/store-reader", async (original) => ({
  ...(await original<typeof import("@/lib/store-reader")>()),
  readStore: mocks.readStore,
}));
vi.mock("@/lib/store-compat", () => ({ checkShopifyCompat: mocks.checkShopifyCompat }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const result =
        table === "brand_profile"
          ? { data: mocks.profile.current, error: null }
          : { data: [], error: null };
      const builder: Record<string, unknown> = {
        select: () => builder,
        limit: () => builder,
        maybeSingle: () => Promise.resolve(result),
        then: (resolve: (value: unknown) => unknown) => resolve(result),
        upsert: (rows: Record<string, unknown>[]) => {
          mocks.upserted = rows;
          return {
            select: () =>
              Promise.resolve({
                data: rows.map((row) => ({ ...row, id: `id-${row.domain}` })),
                error: null,
              }),
          };
        },
      };
      return builder;
    },
  }),
}));

const { suggestCompetitors, suggestAlternativesFor } = await import("@/app/actions/onboarding");

const PROFILE = {
  url: "https://mine.example",
  categories: ["wallets", "cardholders"],
  price_min: 40,
  price_max: 140,
  currency: "USD",
  name: "Mine",
  platform: "shopify",
  catalogue_source: "confirmed",
};

interface Spec {
  domain: string;
  fit?: string;
  shopify?: boolean;
  blocked?: string;
  warning?: boolean;
  categories?: string[];
  price?: [number, number];
}

/** Candidates each search round will name, in order. */
function roundsOf(...rounds: Spec[][]) {
  let search = 0;
  let extraction = 0;
  mocks.create.mockImplementation(async (args: { output_config?: { format?: unknown } }) => {
    if (args.output_config?.format) {
      const round = rounds[extraction++] ?? [];
      return {
        text: JSON.stringify({
          candidates: round.map((c) => ({
            domain: c.domain,
            name: c.domain,
            rationale: `why ${c.domain}`,
            fit: c.fit ?? "good",
          })),
        }),
      };
    }
    search++;
    return { text: `prose ${search}` };
  });

  const specs = new Map(rounds.flat().map((c) => [c.domain, c]));

  mocks.readStore.mockImplementation(async (domain: string) => {
    const spec = specs.get(domain)!;
    if (spec.shopify === false) {
      return { reachable: true, platform: "woocommerce", source: "confirmed", note: "WooCommerce store.", url: `https://${domain}`, domain };
    }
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
      priceMin: spec.price?.[0] ?? 45,
      priceMax: spec.price?.[1] ?? 130,
      categories: spec.categories ?? ["wallets", "cardholders"],
      sampleTitles: [],
    };
  });

  mocks.checkShopifyCompat.mockImplementation(async (origin: string) => {
    const spec = specs.get(origin.replace("https://", ""))!;
    if (spec.blocked) return { status: "blocked", reasons: [spec.blocked], evidence: null, checkedAt: "t" };
    return {
      status: spec.warning ? "warning" : "ok",
      reasons: spec.warning ? ["looks bot-protected"] : [],
      evidence: null,
      checkedAt: "t",
    };
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.profile.current = PROFILE;
  mocks.upserted = [];
});

describe("suggestCompetitors", () => {
  it("keeps only monitorable stores, ranks by match, and hides the weak ones", async () => {
    roundsOf([
      { domain: "close.example", fit: "strong" },
      { domain: "okay.example", fit: "partial", categories: ["wallets"], price: [60, 200] },
      { domain: "far.example", fit: "none", categories: ["coffee"], price: [5, 20] },
      { domain: "woo.example", shopify: false },
      { domain: "locked.example", blocked: "The store is password-protected." },
    ]);

    const result = await suggestCompetitors();

    expect(result.ok).toBe(true);
    const shown = result.suggestions!.map((s) => s.domain);
    expect(shown[0]).toBe("close.example");
    expect(shown).not.toContain("far.example");
    expect(result.suggestions!.every((s) => (s.match_score ?? 0) >= 40)).toBe(true);
    expect(result.belowThreshold).toBe(1);
    expect(result.rejected).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ domain: "woo.example" }),
        expect.objectContaining({ domain: "locked.example", reason: "The store is password-protected." }),
      ]),
    );
    // Scores arrive highest first.
    const scores = result.suggestions!.map((s) => s.match_score ?? 0);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it("saves the weak ones as filtered, so they are never proposed again", async () => {
    roundsOf([{ domain: "close.example", fit: "strong" }, { domain: "far.example", fit: "none", categories: ["coffee"], price: [5, 20] }]);

    await suggestCompetitors();

    const far = mocks.upserted.find((row) => row.domain === "far.example");
    expect(far).toMatchObject({ status: "filtered" });
  });

  it("keeps a bot-protection warning on the suggestion instead of dropping it", async () => {
    roundsOf([{ domain: "close.example", fit: "strong", warning: true }]);

    const result = await suggestCompetitors();

    expect(result.suggestions![0].compat).toMatchObject({ status: "warning", reasons: ["looks bot-protected"] });
  });

  it("searches again, excluding everything already seen, until it has enough", async () => {
    roundsOf(
      [{ domain: "a.example", fit: "strong" }, { domain: "woo1.example", shopify: false }],
      [{ domain: "b.example", fit: "strong" }, { domain: "a.example" }],
      [{ domain: "c.example", fit: "strong" }],
    );

    const result = await suggestCompetitors();

    expect(result.suggestions!.map((s) => s.domain).sort()).toEqual(["a.example", "b.example", "c.example"]);
    const searches = mocks.create.mock.calls.filter(([args]) => !args.output_config?.format);
    expect(searches).toHaveLength(3);
    const secondPrompt = searches[1][0].messages[0].content as string;
    expect(secondPrompt).toContain("a.example");
    expect(secondPrompt).toContain("woo1.example");
  });

  it("stops as soon as it has three strong matches, without spending more searches", async () => {
    roundsOf(
      [
        { domain: "a.example", fit: "strong" },
        { domain: "b.example", fit: "strong" },
        { domain: "c.example", fit: "strong" },
      ],
      [{ domain: "d.example", fit: "strong" }],
    );

    const result = await suggestCompetitors();

    const searches = mocks.create.mock.calls.filter(([args]) => !args.output_config?.format);
    expect(searches).toHaveLength(1);
    expect(result.strongMatches).toBe(3);
  });

  it("keeps searching when matches are only middling, then reports how many were strong", async () => {
    const middling = (domain: string): Spec => ({ domain, fit: "partial", categories: ["wallets"], price: [60, 200] });
    roundsOf([middling("m1.example"), middling("m2.example")], [middling("m3.example")], [middling("m4.example")]);

    const result = await suggestCompetitors();

    const searches = mocks.create.mock.calls.filter(([args]) => !args.output_config?.format);
    expect(searches).toHaveLength(3);
    expect(result.suggestions!.length).toBe(4);
    expect(result.strongMatches).toBe(0);
  });

  it("never returns more than the maximum", async () => {
    roundsOf(
      Array.from({ length: 11 }, (_, i): Spec => ({ domain: `s${i}.example`, fit: "strong" })),
    );

    const result = await suggestCompetitors();

    expect(result.suggestions).toHaveLength(8);
  });

  it("stops searching once the model has nothing new", async () => {
    roundsOf([{ domain: "a.example", fit: "strong" }], [{ domain: "a.example" }]);

    await suggestCompetitors();

    const searches = mocks.create.mock.calls.filter(([args]) => !args.output_config?.format);
    expect(searches).toHaveLength(2);
  });

  it("returns an empty result with the reasons when nothing qualifies", async () => {
    roundsOf([{ domain: "woo.example", shopify: false }], [], []);

    const result = await suggestCompetitors();

    expect(result).toMatchObject({ ok: true, suggestions: [] });
    expect(result.rejected).toHaveLength(1);
  });

  it("fails clearly when the first search fails, but keeps earlier rounds if a later one does", async () => {
    mocks.create.mockRejectedValue(new Error("rate limited"));
    expect(await suggestCompetitors()).toMatchObject({ ok: false, error: expect.stringMatching(/search failed/i) });

    roundsOf([{ domain: "a.example", fit: "strong" }]);
    const original = mocks.create.getMockImplementation()!;
    let searchCalls = 0;
    mocks.create.mockImplementation(async (args: { output_config?: { format?: unknown } }) => {
      if (!args.output_config?.format && ++searchCalls === 2) throw new Error("boom");
      return original(args);
    });

    const result = await suggestCompetitors();
    expect(result.ok).toBe(true);
    expect(result.suggestions!.map((s) => s.domain)).toEqual(["a.example"]);
  });

  it("asks for a brand profile first", async () => {
    mocks.profile.current = null;
    expect(await suggestCompetitors()).toMatchObject({ ok: false, error: expect.stringMatching(/Read your store first/) });
  });
});

describe("suggestAlternativesFor", () => {
  it("stays unscored and unfiltered, with a single search round", async () => {
    roundsOf([{ domain: "alt.example", fit: "none", categories: ["coffee"], price: [5, 20] }], [{ domain: "more.example" }]);

    const result = await suggestAlternativesFor("KFC", "https://kfc.com");

    expect(result.suggestions!.map((s) => s.domain)).toEqual(["alt.example"]);
    expect(result.suggestions![0].match_score).toBeNull();
    expect(result.strongMatches).toBeNull();
    const searches = mocks.create.mock.calls.filter(([args]) => !args.output_config?.format);
    expect(searches).toHaveLength(1);
  });
});

describe("discoverFromInput", () => {
  it("refuses empty input before touching anything", async () => {
    const { discoverFromInput } = await import("@/app/actions/onboarding");
    mocks.create.mockClear();
    mocks.readStore.mockClear();

    const result = await discoverFromInput("   ");

    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/website address, or describe/) });
    expect(mocks.create).not.toHaveBeenCalled();
    expect(mocks.readStore).not.toHaveBeenCalled();
  });
});
