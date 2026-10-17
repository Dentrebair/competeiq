import { describe, expect, it } from "vitest";

import { profileAccuracy } from "@/lib/profile-accuracy";

const profile = (over: Record<string, unknown> = {}) =>
  ({ catalogue_source: "confirmed", url: "https://mine.example", priorities: "Protect premium pricing", notes: "Never below 30% margin", categories: ["wallets"], ...over }) as never;

describe("profileAccuracy", () => {
  it("is low, with two things to add, when there is no profile at all", () => {
    const result = profileAccuracy(null);
    expect(result.level).toBe("low");
    expect(result.actions).toHaveLength(2);
  });

  it("is good with a read store, goals and notes, and asks for nothing", () => {
    expect(profileAccuracy(profile())).toEqual({ level: "good", actions: [] });
  });

  it("is fair, asking only for notes, when everything but notes is there", () => {
    const result = profileAccuracy(profile({ notes: null }));
    expect(result.level).toBe("fair");
    expect(result.actions).toHaveLength(1);
    expect(result.actions[0]).toMatch(/margins/);
  });

  it("is fair when only goals are missing", () => {
    const result = profileAccuracy(profile({ priorities: "  " }));
    expect(result.level).toBe("fair");
    expect(result.actions.some((a) => /goals/.test(a))).toBe(true);
  });

  it("is low when the store is only described and there are no goals", () => {
    const result = profileAccuracy(profile({ catalogue_source: "described", url: null, priorities: null }));
    expect(result.level).toBe("low");
    expect(result.actions.some((a) => /web address/.test(a))).toBe(true);
  });

  it("flags figures that were estimated from the site", () => {
    const result = profileAccuracy(profile({ catalogue_source: "inferred" }));
    expect(result.level).toBe("fair");
    expect(result.actions[0]).toMatch(/estimated/);
  });
});
