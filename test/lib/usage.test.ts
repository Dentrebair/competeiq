import { describe, expect, it } from "vitest";

import { usageOf, utcDayStart, utcMonthStart } from "@/lib/usage";

const entries = [
  { kind: "check_started", created_at: "2026-12-30T00:00:00.000Z" },
  // How Postgres writes a time, which does not sort like the line above.
  { kind: "check_started", created_at: "2026-12-30T09:15:00.123456+00:00" },
  { kind: "check_started", created_at: "2026-12-29T23:59:59+00:00" },
  { kind: "ad_check", created_at: "2026-12-02T08:00:00+00:00" },
];

describe("what a brand has used", () => {
  it("starts the day and the month at midnight UTC, wherever the server is", () => {
    const now = new Date("2026-12-30T23:30:00-05:00");
    expect(utcDayStart(now)).toBe("2026-12-31T00:00:00.000Z");
    expect(utcMonthStart(now)).toBe("2026-12-01T00:00:00.000Z");
  });

  it("counts one kind, and only since the moment given", () => {
    expect(usageOf(entries, "check_started", "2026-12-30T00:00:00.000Z")).toBe(2);
    expect(usageOf(entries, "ad_check")).toBe(1);
    expect(usageOf(entries, "review_brief")).toBe(0);
    expect(usageOf(null, "ad_check")).toBe(0);
  });
});
