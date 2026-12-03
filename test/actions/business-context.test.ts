import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  existing: { current: { id: "p1" } as { id: string } | null },
  updates: [] as Record<string, unknown>[],
  inserts: [] as Record<string, unknown>[],
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/dal", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: () => {
      const builder: Record<string, unknown> = {
        select: () => builder,
        limit: () => builder,
        maybeSingle: () => Promise.resolve({ data: mocks.existing.current, error: null }),
        update: (patch: Record<string, unknown>) => {
          mocks.updates.push(patch);
          return { eq: () => Promise.resolve({ error: null }) };
        },
        insert: (row: Record<string, unknown>) => {
          mocks.inserts.push(row);
          return Promise.resolve({ error: null });
        },
      };
      return builder;
    },
  }),
}));

const { saveBusinessContext } = await import("@/app/actions/onboarding");

const form = (values: Record<string, string>) => {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.set(key, value);
  return data;
};

beforeEach(() => {
  mocks.existing.current = { id: "p1" };
  mocks.updates.length = 0;
  mocks.inserts.length = 0;
});

describe("saveBusinessContext", () => {
  it("saves the three follow-up answers with priorities and notes, blank becoming null", async () => {
    const result = await saveBusinessContext(
      form({ priorities: "Grow", notes: "", margin_limits: " 35% floor ", stock_constraints: "", target_customer: "Home brewers" }),
    );
    expect(result.ok).toBe(true);
    expect(mocks.updates[0]).toEqual({
      priorities: "Grow",
      notes: null,
      margin_limits: "35% floor",
      stock_constraints: null,
      target_customer: "Home brewers",
    });
  });

  it("leaves saved answers alone when the form does not send them", async () => {
    await saveBusinessContext(form({ priorities: "Grow", notes: "" }));
    expect(mocks.updates[0]).toEqual({ priorities: "Grow", notes: null });
  });

  it("creates the profile from an answer alone", async () => {
    mocks.existing.current = null;
    const result = await saveBusinessContext(form({ priorities: "", notes: "", target_customer: "Home brewers" }));
    expect(result.ok).toBe(true);
    expect(mocks.inserts[0]).toMatchObject({ target_customer: "Home brewers", catalogue_source: "described" });
  });

  it("refuses an answer that is too long", async () => {
    const result = await saveBusinessContext(form({ priorities: "", notes: "", margin_limits: "x".repeat(5000) }));
    expect(result.ok).toBe(false);
    expect(mocks.updates).toHaveLength(0);
  });
});
