import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { getSignalStatus } from "@/lib/signal-status";

const NOW = new Date("2026-10-16T12:00:00Z");
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe("getSignalStatus — no change history", () => {
  it("calls a signal first seen within a day a new signal", () => {
    expect(getSignalStatus(null, 0, ago(10 * MIN))).toEqual({ message: "New signal 10m ago", color: "fresh" });
    expect(getSignalStatus(null, 0, ago(5 * HOUR))).toEqual({ message: "New signal 5h ago", color: "fresh" });
  });

  it("states the age of an older signal, muted", () => {
    expect(getSignalStatus(null, 0, ago(3 * DAY))).toEqual({ message: "Signal since 3d ago", color: "quiet" });
    expect(getSignalStatus(null, 0, ago(15 * DAY))).toEqual({ message: "Signal since 2w ago", color: "quiet" });
  });
});

describe("getSignalStatus — with history", () => {
  it("is fresh just after a change", () => {
    expect(getSignalStatus(ago(2 * MIN), 1, ago(2 * MIN))).toEqual({ message: "Just changed", color: "fresh" });
    expect(getSignalStatus(ago(30 * MIN), 1, ago(30 * MIN)).color).toBe("fresh");
  });

  it("mutes a change that is more than four hours old", () => {
    expect(getSignalStatus(ago(6 * HOUR), 1, ago(6 * HOUR))).toEqual({ message: "Changed 6h ago", color: "quiet" });
    expect(getSignalStatus(ago(3 * DAY), 1, ago(3 * DAY))).toEqual({ message: "Changed 3d ago", color: "quiet" });
  });

  it("is stable after a week without change", () => {
    expect(getSignalStatus(ago(15 * DAY), 1, ago(15 * DAY))).toEqual({ message: "Stable for 2w", color: "stable" });
  });

  it("flags a signal that moved again after an old alert", () => {
    expect(getSignalStatus(ago(1 * DAY), 2, ago(5 * DAY))).toEqual({
      message: "Changed again yesterday",
      color: "watch",
    });
  });

  it("calls five or more changes in thirty days noise, and that wins", () => {
    expect(getSignalStatus(ago(2 * MIN), 7, ago(2 * MIN))).toEqual({
      message: "Noise: 7 changes this month",
      color: "watch",
    });
  });

  it("does not call a long-quiet signal noisy on a stale count", () => {
    expect(getSignalStatus(ago(45 * DAY), 9, ago(45 * DAY))).toEqual({
      message: "Stable for 6w",
      color: "stable",
    });
  });

  it("never uses a severity colour", () => {
    const colours = [
      getSignalStatus(null, 0, ago(MIN)).color,
      getSignalStatus(ago(MIN), 9, ago(MIN)).color,
      getSignalStatus(ago(40 * DAY), 0, ago(40 * DAY)).color,
    ];
    for (const colour of colours) expect(["fresh", "watch", "stable", "quiet"]).toContain(colour);
  });
});
