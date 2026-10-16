import { describe, expect, it } from "vitest";

import { EXPECTED_SEARCHES, WEIGHTS, createProgress } from "@/lib/discovery-progress";

describe("createProgress", () => {
  it("starts at zero and finishes at one hundred, and only finishing reaches it", () => {
    const progress = createProgress({ profile: true, rounds: 3 });
    expect(progress.at({ stage: "profile", fraction: 0 })).toBe(0);
    expect(progress.at({ stage: "check", round: 3, fraction: 1 })).toBeLessThan(100);
    expect(progress.at({ stage: "save", round: 3, fraction: 1 })).toBeLessThan(100);
    expect(progress.finished()).toBe(100);
  });

  it("never goes backwards, even if a later report is for an earlier position", () => {
    const progress = createProgress({ profile: false, rounds: 3 });
    const late = progress.at({ stage: "check", round: 2, fraction: 0.5 });
    expect(progress.at({ stage: "search", round: 1, fraction: 0.1 })).toBe(late);
  });

  it("moves forward as stages complete, in order", () => {
    const progress = createProgress({ profile: true, rounds: 3 });
    const seen = [
      progress.at({ stage: "profile", fraction: 1 }),
      progress.at({ stage: "search", round: 1, fraction: 0.5 }),
      progress.at({ stage: "search", round: 1, fraction: 1 }),
      progress.at({ stage: "check", round: 1, fraction: 1 }),
      progress.at({ stage: "search", round: 2, fraction: 1 }),
      progress.at({ stage: "check", round: 3, fraction: 1 }),
    ];
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("shares the work in proportion to how long each stage really takes", () => {
    const progress = createProgress({ profile: false, rounds: 1 });
    const afterSearch = progress.at({ stage: "search", round: 1, fraction: 1 });
    const total = WEIGHTS.search + WEIGHTS.check + WEIGHTS.save;
    expect(afterSearch).toBe(Math.floor((100 * WEIGHTS.search) / total));
    // The search is the long stage, so most of the bar is behind you once it ends.
    expect(afterSearch).toBeGreaterThan(60);
  });

  it("counts the profile step only when there is one", () => {
    // With a profile step, the first search starts with that work already behind it.
    expect(createProgress({ profile: true, rounds: 3 }).at({ stage: "search", round: 1, fraction: 0 })).toBeGreaterThan(0);
    expect(createProgress({ profile: false, rounds: 3 }).at({ stage: "search", round: 1, fraction: 0 })).toBe(0);
    // And the profile step takes up its own share of the bar.
    expect(createProgress({ profile: true, rounds: 3 }).at({ stage: "profile", fraction: 1 })).toBe(
      Math.floor((100 * WEIGHTS.profile) / (WEIGHTS.profile + 3 * (WEIGHTS.search + WEIGHTS.check + WEIGHTS.save))),
    );
  });

  it("gives each possible round its share, so an unneeded round leaves room to jump to the end", () => {
    const three = createProgress({ profile: false, rounds: 3 }).at({ stage: "save", round: 1, fraction: 1 });
    const one = createProgress({ profile: false, rounds: 1 }).at({ stage: "save", round: 1, fraction: 1 });
    expect(three).toBeLessThan(40);
    expect(one).toBeGreaterThan(95);
  });

  it("clamps out-of-range fractions and defaults", () => {
    const progress = createProgress({ profile: false, rounds: 1 });
    expect(progress.at({ stage: "search", round: 1, fraction: -5 })).toBe(0);
    expect(progress.at({ stage: "search", round: 1, fraction: 99 })).toBe(
      Math.floor((100 * WEIGHTS.search) / (WEIGHTS.search + WEIGHTS.check + WEIGHTS.save)),
    );
    expect(createProgress({ profile: false, rounds: 0 }).at({ stage: "search" })).toBe(0);
  });

  it("expects several web searches in the search stage", () => {
    expect(EXPECTED_SEARCHES).toBeGreaterThan(1);
  });
});
