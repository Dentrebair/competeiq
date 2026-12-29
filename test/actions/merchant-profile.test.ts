import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  existing: { current: null as Record<string, unknown> | null },
  update: vi.fn(),
  insert: vi.fn(),
  list: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/dal", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/store-reader", async (original) => ({
  ...(await original<typeof import("@/lib/store-reader")>()),
  listShopifyProducts: mocks.list,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: mocks.existing.current, error: null }),
        update: (patch: unknown) => ({ eq: async () => (mocks.update(patch), { error: null }) }),
        insert: async (row: unknown) => (mocks.insert(row), { error: null }),
      };
      return builder;
    },
  }),
}));

const { listOwnProducts, saveBrandProfile, saveMerchantProfile } = await import("@/app/actions/onboarding");

const live = {
  stage: "early_live",
  target_niche: null,
  pricing_posture: "competitive_match",
  priority_90d: "protect_margin",
  active_channels: [],
  hero_products: [],
};
const prelaunch = { ...live, stage: "early_prelaunch", target_niche: "Cold brew", priority_90d: "validate_offer" };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.existing.current = { id: "p1", url: "https://mine.example" };
});

describe("saveMerchantProfile", () => {
  it("saves only the answers, so what was read from the store is left alone", async () => {
    expect(await saveMerchantProfile({ ...live, name: "Hacked", brand_id: "x" })).toEqual({ ok: true });
    expect(mocks.update).toHaveBeenCalledWith(live);
  });

  it("needs a verified store once the business is selling, but not before", async () => {
    mocks.existing.current = null;
    expect(await saveMerchantProfile(live)).toEqual({ ok: false, error: "Verify your store address first." });
    expect(mocks.insert).not.toHaveBeenCalled();

    expect((await saveMerchantProfile(prelaunch)).ok).toBe(true);
    expect(mocks.insert).toHaveBeenCalledWith({ url: null, catalogue_source: "described", ...prelaunch });
  });

  it("writes nothing when an answer is missing", async () => {
    expect((await saveMerchantProfile({ ...live, pricing_posture: null })).ok).toBe(false);
    expect(mocks.update).not.toHaveBeenCalled();
  });
});

describe("saveBrandProfile", () => {
  const described = {
    url: null, name: null, platform: "none", catalogueSource: "described" as const, categories: [], productCount: null,
    priceMin: null, priceMax: null, currency: null, audience: null, positioning: null, note: "",
  };

  it("does not let a description erase the address of a store that is live", async () => {
    mocks.existing.current = { id: "p1", stage: "growth" };
    expect((await saveBrandProfile(described)).error).toMatch(/web address/);
    expect(mocks.update).not.toHaveBeenCalled();

    mocks.existing.current = { id: "p1", stage: null };
    expect((await saveBrandProfile(described)).ok).toBe(true);
  });
});

describe("listOwnProducts", () => {
  it("reads the saved store, and points to typing them in when it cannot be read", async () => {
    mocks.list.mockResolvedValue({ products: [], mayHaveMore: false });
    expect((await listOwnProducts()).ok).toBe(true);
    expect(mocks.list).toHaveBeenCalledWith("https://mine.example");

    mocks.list.mockResolvedValue(null);
    expect(await listOwnProducts()).toMatchObject({ ok: false, error: expect.stringContaining("by name") });
  });
});
