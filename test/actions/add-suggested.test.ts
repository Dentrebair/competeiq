import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  addCompetitor: vi.fn(),
  competitorCount: { current: 0 },
  suggestions: new Map<string, Record<string, unknown>>(),
  updates: [] as { table: string; patch: Record<string, unknown>; id: unknown }[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/dal", () => ({ requireUser: vi.fn(), getBrand: async () => ({ id: "brand-1", maxCompetitors: 2 }) }));
vi.mock("@/app/actions/competitors", () => ({ addCompetitor: mocks.addCompetitor }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      let pending: { patch: Record<string, unknown> } | null = null;
      let eqId: unknown = null;
      const builder: Record<string, unknown> = {
        select: () => builder,
        update: (patch: Record<string, unknown>) => {
          pending = { patch };
          return builder;
        },
        eq: (_column: string, value: unknown) => {
          eqId = value;
          if (pending) mocks.updates.push({ table, patch: pending.patch, id: value });
          return builder;
        },
        maybeSingle: () =>
          Promise.resolve({ data: table === "competitor_suggestions" ? (mocks.suggestions.get(String(eqId)) ?? null) : null, error: null }),
        then: (done: (value: unknown) => unknown) =>
          done(table === "competitors" ? { count: mocks.competitorCount.current, error: null } : { data: [], error: null }),
      };
      return builder;
    },
  }),
}));

const { addSuggestedCompetitors } = await import("@/app/actions/onboarding");

const TEN = { choice: "10", custom: "", links: "" };
const ALL = ["sku_price_change", "catalog_change", "promo_discount", "inventory_status"];

const suggestion = (id: string) => ({ id, name: `Brand ${id}`, url: `https://${id}.example`, domain: `${id}.example` });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.competitorCount.current = 0;
  mocks.suggestions.clear();
  mocks.updates.length = 0;
  for (const id of ["a", "b", "c"]) mocks.suggestions.set(id, suggestion(id));
  mocks.addCompetitor.mockResolvedValue({ ok: true, error: null, warning: null });
});

describe("addSuggestedCompetitors: checks before adding anything", () => {
  it.each([
    ["nothing selected", [], /at least one competitor/],
    ["a competitor with no signals", [{ id: "a", signals: [], products: TEN }], /at least one signal/],
    ["a signal that does not exist", [{ id: "a", signals: ["made_up"], products: TEN }], /at least one signal/],
    ["no choice of products", [{ id: "a", signals: ALL, products: { choice: "", custom: "", links: "" } }], /how many products/],
    ["a signal nothing collects yet", [{ id: "a", signals: ["newsletter"], products: TEN }], /at least one signal/],
  ])("refuses %s", async (_label, selections, message) => {
    const result = await addSuggestedCompetitors(selections);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(message);
    expect(mocks.addCompetitor).not.toHaveBeenCalled();
  });

  it("refuses more than the free slots left, saying how many are open", async () => {
    mocks.competitorCount.current = 1;

    const result = await addSuggestedCompetitors([
      { id: "a", signals: ALL, products: TEN },
      { id: "b", signals: ALL, products: TEN },
    ]);

    expect(result).toMatchObject({ ok: false, error: "You can add 1 more competitor.", results: [] });
    expect(mocks.addCompetitor).not.toHaveBeenCalled();
  });

  it("says plainly when the free tier is already full", async () => {
    mocks.competitorCount.current = 2;

    const result = await addSuggestedCompetitors([{ id: "a", signals: ALL, products: TEN }]);

    expect(result.error).toMatch(/reached your limit of 2 competitors/);
    expect(mocks.addCompetitor).not.toHaveBeenCalled();
  });
});

describe("addSuggestedCompetitors: adding", () => {
  it("adds each with its own signals, and marks each suggestion accepted", async () => {
    const result = await addSuggestedCompetitors([
      { id: "a", signals: ["sku_price_change", "promo_discount"], products: TEN },
      { id: "b", signals: ALL, products: TEN },
    ]);

    expect(result).toEqual({ ok: true, results: [{ id: "a", ok: true }, { id: "b", ok: true }] });

    const sent = mocks.addCompetitor.mock.calls.map((call) => {
      const form = call[1] as FormData;
      return { name: form.get("name"), url: form.get("url"), signals: form.getAll("signals"), products: form.get("products") };
    });
    expect(sent).toEqual([
      { name: "Brand a", url: "https://a.example", signals: ["sku_price_change", "promo_discount"], products: "10" },
      { name: "Brand b", url: "https://b.example", signals: ALL, products: "10" },
    ]);
    expect(mocks.updates.filter((u) => u.patch.status === "accepted").map((u) => u.id)).toEqual(["a", "b"]);
  });

  it("adds one at a time, so each add re-checks the limit against the real count", async () => {
    let inFlight = 0;
    let overlapped = false;
    mocks.addCompetitor.mockImplementation(async () => {
      inFlight++;
      if (inFlight > 1) overlapped = true;
      await new Promise((resolve) => setTimeout(resolve, 5));
      inFlight--;
      return { ok: true, error: null, warning: null };
    });

    await addSuggestedCompetitors([
      { id: "a", signals: ALL, products: TEN },
      { id: "b", signals: ALL, products: TEN },
    ]);

    expect(overlapped).toBe(false);
  });

  it("carries on past one that fails, and does not mark that one accepted", async () => {
    mocks.addCompetitor
      .mockResolvedValueOnce({ ok: false, error: "That store has since put up a password page.", warning: null })
      .mockResolvedValueOnce({ ok: true, error: null, warning: "Saved, but its schedule could not be set." });

    const result = await addSuggestedCompetitors([
      { id: "a", signals: ALL, products: TEN },
      { id: "b", signals: ALL, products: TEN },
    ]);

    expect(result.ok).toBe(false);
    expect(result.results).toEqual([
      { id: "a", ok: false, error: "That store has since put up a password page." },
      { id: "b", ok: true, warning: "Saved, but its schedule could not be set." },
    ]);
    expect(mocks.updates.filter((u) => u.patch.status === "accepted").map((u) => u.id)).toEqual(["b"]);
  });

  it("reports a suggestion that has since gone, without stopping the rest", async () => {
    mocks.suggestions.delete("a");

    const result = await addSuggestedCompetitors([
      { id: "a", signals: ALL, products: TEN },
      { id: "b", signals: ALL, products: TEN },
    ]);

    expect(result.results[0]).toEqual({ id: "a", ok: false, error: "That suggestion is no longer available." });
    expect(result.results[1]).toMatchObject({ id: "b", ok: true });
  });
});
