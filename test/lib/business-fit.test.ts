import { describe, expect, it } from "vitest";

import { businessFit } from "@/lib/business-fit";

const profile = (over: Record<string, unknown> = {}) =>
  ({ catalogue_source: "confirmed", priorities: "Protect premium pricing", notes: "Never below 30% margin", categories: ["wallets"], ...over }) as never;

describe("businessFit", () => {
  it("is 0 with no profile", () => {
    expect(businessFit(null)).toBe(0);
  });

  it("is 100 with a store read from its feed, goals, notes and categories", () => {
    expect(businessFit(profile())).toBe(100);
  });

  it("drops by what is missing: notes 20, goals 30", () => {
    expect(businessFit(profile({ notes: null }))).toBe(80);
    expect(businessFit(profile({ priorities: "  " }))).toBe(70);
    expect(businessFit(profile({ notes: null, priorities: null }))).toBe(50);
  });

  it("trusts a catalogue read from the feed more than an estimate or a description", () => {
    const fit = (source: string) => businessFit(profile({ catalogue_source: source }));
    expect(fit("confirmed")).toBeGreaterThan(fit("page_data"));
    expect(fit("page_data")).toBeGreaterThan(fit("inferred"));
    expect(fit("inferred")).toBeGreaterThan(fit("described"));
  });

  it("stays between 0 and 100 for any combination", () => {
    for (const source of ["confirmed", "page_data", "inferred", "described", null, "unknown"]) {
      for (const priorities of [null, "x"]) {
        for (const notes of [null, "x"]) {
          for (const categories of [[], ["a"]]) {
            const value = businessFit(profile({ catalogue_source: source, priorities, notes, categories }));
            expect(value).toBeGreaterThanOrEqual(0);
            expect(value).toBeLessThanOrEqual(100);
          }
        }
      }
    }
  });
});
