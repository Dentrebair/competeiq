import { describe, expect, it } from "vitest";

import { formatDayRange } from "@/lib/format";

describe("formatDayRange", () => {
  it("names both ends and the year once, with plain spaces a browser would write too", () => {
    expect(formatDayRange("2026-12-24", "2026-12-30")).toBe("Dec 24 to Dec 30, 2026");
    expect(formatDayRange("2026-12-28", "2027-01-03")).toBe("Dec 28 to Jan 3, 2027");
  });
});
