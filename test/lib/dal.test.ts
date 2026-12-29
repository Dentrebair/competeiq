import { beforeEach, describe, expect, it, vi } from "vitest";

/** Who gets in: signed in, and with a brand. */

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  brand: { data: null as object | null, error: null as { message: string } | null },
}));
vi.mock("react", async (original) => ({ ...(await original<typeof import("react")>()), cache: (fn: unknown) => fn }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => {
    const builder = { select: () => builder, limit: () => builder, maybeSingle: async () => state.brand };
    return { auth: { getUser: async () => ({ data: { user: state.user }, error: null }) }, from: () => builder };
  },
}));

const { getBrand, requireUser, requireUserOrRespond } = await import("@/lib/dal");

beforeEach(() => {
  state.user = { id: "u1" };
  state.brand = { data: { id: "b1", name: "Mine", max_competitors: 4, max_ai_usd_per_day: "3.00" }, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("getting in", () => {
  it("lets an owner through, with their brand's own limits", async () => {
    expect(await requireUser()).toEqual({ id: "u1" });
    expect(await requireUserOrRespond()).toBeNull();
    expect(await getBrand()).toEqual({ id: "b1", name: "Mine", maxCompetitors: 4, maxAiUsdPerDay: 3 });
  });

  it("sends anyone not signed in to the login page", async () => {
    state.user = null;
    await expect(requireUser()).rejects.toThrow("redirect /login");
    expect((await requireUserOrRespond())?.status).toBe(401);
  });

  it("explains a login with no brand, instead of showing an empty app", async () => {
    state.brand = { data: null, error: null };
    await expect(requireUser()).rejects.toThrow("redirect /no-brand");
    expect((await requireUserOrRespond())?.status).toBe(403);
  });

  it("does not mistake a failed read for having no brand", async () => {
    state.brand = { data: null, error: { message: "down" } };
    await expect(requireUser()).rejects.toThrow(/Could not read this login's brand/);
    expect((await requireUserOrRespond())?.status).toBe(503);
  });
});
