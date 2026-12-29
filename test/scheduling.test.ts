import { describe, expect, it } from "vitest";

import {
  automaticCadence,
  fastestEnabledFrequency,
  frequencyToCron,
  isSchedulableFrequency,
  nextCheckAt,
  scheduleFor,
} from "@/lib/scheduling";
import type { SignalConfigForScheduling } from "@/lib/scheduling";

const config = (
  signal_type: SignalConfigForScheduling["signal_type"],
  frequency_hours: number,
  enabled = true,
): SignalConfigForScheduling => ({ signal_type, frequency_hours, enabled });

describe("frequencyToCron", () => {
  it("converts sub-daily hours to an hourly step", () => {
    expect(frequencyToCron(1)).toBe("0 */1 * * *");
    expect(frequencyToCron(3)).toBe("0 */3 * * *");
    expect(frequencyToCron(12)).toBe("0 */12 * * *");
  });

  it("handles exactly 24 hours as daily, not an invalid hour step", () => {
    expect(frequencyToCron(24)).toBe("0 0 * * *");
  });

  it("converts multi-day multiples of 24 to a day-of-month step", () => {
    expect(frequencyToCron(48)).toBe("0 0 */2 * *");
    expect(frequencyToCron(168)).toBe("0 0 */7 * *");
  });

  it("covers every choice the UI actually offers (monitoring.tsx CADENCE_CHOICES)", () => {
    for (const hours of [1, 3, 6, 8, 12, 24, 48, 168]) {
      expect(() => frequencyToCron(hours)).not.toThrow();
    }
  });

  it("throws rather than silently misbehaving on a value that doesn't divide cleanly", () => {
    expect(() => frequencyToCron(30)).toThrow(/does not convert cleanly/);
  });

  it("throws on a non-positive or non-integer value", () => {
    expect(() => frequencyToCron(0)).toThrow();
    expect(() => frequencyToCron(-3)).toThrow();
    expect(() => frequencyToCron(2.5)).toThrow();
  });
});

describe("fastestEnabledFrequency", () => {
  it("picks the smallest frequency among enabled, live signals", () => {
    const configs = [config("sku_price_change", 3), config("promo_discount", 6), config("catalog_change", 24)];
    expect(fastestEnabledFrequency(configs)).toBe(3);
  });

  it("ignores disabled signals", () => {
    const configs = [config("sku_price_change", 1, false), config("promo_discount", 6)];
    expect(fastestEnabledFrequency(configs)).toBe(6);
  });

  it("ignores signals that are not yet live, even if enabled", () => {
    // ad_creative is not live per lib/signals.ts SIGNAL_AVAILABILITY.
    const configs = [config("ad_creative", 1), config("promo_discount", 8)];
    expect(fastestEnabledFrequency(configs)).toBe(8);
  });

  it("returns null when nothing qualifies", () => {
    expect(fastestEnabledFrequency([config("sku_price_change", 3, false)])).toBeNull();
    expect(fastestEnabledFrequency([])).toBeNull();
  });
});

describe("scheduleFor", () => {
  const on = { active: true, auto_check: true };
  const liveConfigs = [config("sku_price_change", 3), config("catalog_change", 168)];

  it("schedules nothing while automatic checks are off, or the competitor is paused", () => {
    expect(scheduleFor({ active: true, auto_check: false }, liveConfigs)).toBeNull();
    expect(scheduleFor({ active: false, auto_check: true }, liveConfigs)).toBeNull();
  });

  it("checks once a day at most, whatever a signal is set to", () => {
    expect(scheduleFor(on, liveConfigs)).toEqual({ cron: "0 0 * * *" });
    expect(automaticCadence(on, [config("sku_price_change", 168)])).toBe(168);
  });

  it("returns null for an active competitor with nothing enabled", () => {
    expect(scheduleFor(on, [config("sku_price_change", 6, false)])).toBeNull();
  });
});

describe("nextCheckAt", () => {
  const next = (hours: number, now: string) => new Date(nextCheckAt(hours, Date.parse(now))).toISOString();

  it("is the next midnight UTC for a daily check, even at midnight itself", () => {
    expect(next(24, "2026-12-28T18:30:00Z")).toBe("2026-12-29T00:00:00.000Z");
    expect(next(24, "2026-12-28T00:00:00Z")).toBe("2026-12-29T00:00:00.000Z");
  });

  it("follows the days a longer cadence's cron steps through", () => {
    expect(next(168, "2026-12-16T09:00:00Z")).toBe("2026-12-22T00:00:00.000Z");
    expect(next(168, "2026-12-29T09:00:00Z")).toBe("2027-01-01T00:00:00.000Z");
    expect(next(48, "2026-12-28T09:00:00Z")).toBe("2026-12-29T00:00:00.000Z");
  });
});

describe("isSchedulableFrequency", () => {
  it("accepts every cadence that can become a cron, within the allowed range", () => {
    for (const hours of [1, 3, 12, 23, 24, 48, 72, 168]) expect(isSchedulableFrequency(hours), String(hours)).toBe(true);
  });

  it("refuses what would save and then never schedule, or is out of range or not a number", () => {
    for (const bad of [0, -1, 30, 25, 100, 169, 336, 1.5, NaN, "24", null, undefined]) {
      expect(isSchedulableFrequency(bad), String(bad)).toBe(false);
    }
  });

  it("agrees with frequencyToCron, so the two cannot drift apart", () => {
    for (let hours = 1; hours <= 168; hours++) {
      const converts = (() => { try { frequencyToCron(hours); return true; } catch { return false; } })();
      expect(isSchedulableFrequency(hours), String(hours)).toBe(converts);
    }
  });
});
