import { describe, expect, it } from "vitest";

import { toPoints } from "@/lib/points";

describe("toPoints", () => {
  it("returns one point per line and strips bullet or number markers", () => {
    expect(toPoints("- First effect.\n* Second effect.\n3. Third effect.\n• Fourth.")).toEqual([
      "First effect.",
      "Second effect.",
      "Third effect.",
      "Fourth.",
    ]);
  });

  it("splits a paragraph into sentences when there are no line breaks", () => {
    expect(toPoints("It hits your entry price. It also pulls repeat buyers. Hold for two weeks.")).toEqual([
      "It hits your entry price.",
      "It also pulls repeat buyers.",
      "Hold for two weeks.",
    ]);
  });

  it("does not split on abbreviations, decimals or a name like Dr. Tim's", () => {
    const points = toPoints("Dr. Tim's baseline covers 5.5 categories in the U.S. market. It does not touch you.");
    expect(points).toEqual(["Dr. Tim's baseline covers 5.5 categories in the U.S. market.", "It does not touch you."]);
  });

  it("keeps at most the requested number, and handles empty input", () => {
    expect(toPoints("a\nb\nc\nd\ne\nf", 3)).toEqual(["a", "b", "c"]);
    expect(toPoints("")).toEqual([]);
    expect(toPoints(null)).toEqual([]);
    expect(toPoints("   \n  ")).toEqual([]);
  });
});
