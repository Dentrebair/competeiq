import { describe, expect, it } from "vitest";

import { COMPLETE_HOLD_MS, PROGRESS_STOPS, progressColor } from "@/lib/progress-color";

const parse = (value: string) => {
  const m = /^hsl\(([\d.]+) ([\d.]+)% ([\d.]+)%\)$/.exec(value);
  if (!m) throw new Error(`not an hsl colour: ${value}`);
  return { h: Number(m[1]), s: Number(m[2]), l: Number(m[3]) };
};

describe("progressColor", () => {
  it("starts light red and ends grass green", () => {
    const start = parse(progressColor(0));
    const end = parse(progressColor(100));
    expect(start.h).toBeLessThan(10);
    expect(end.h).toBeGreaterThan(85);
    expect(end.h).toBeLessThan(125);
    expect(end.s).toBeGreaterThan(50);
  });

  it("hits yellow then orange on the way", () => {
    expect(parse(progressColor(33)).h).toBeGreaterThan(40);
    expect(parse(progressColor(33)).h).toBeLessThan(55);
    expect(parse(progressColor(66)).h).toBeGreaterThan(20);
    expect(parse(progressColor(66)).h).toBeLessThan(34);
  });

  it("keeps every colour light enough to read as light, never dark", () => {
    for (let p = 0; p <= 100; p += 5) expect(parse(progressColor(p)).l).toBeGreaterThanOrEqual(44);
    expect(PROGRESS_STOPS.every((stop) => stop.l >= 44)).toBe(true);
  });

  it("blends smoothly between stops", () => {
    const a = parse(progressColor(10)).h;
    const b = parse(progressColor(20)).h;
    expect(b).toBeGreaterThan(a);
  });

  it("clamps out-of-range and non-numeric input", () => {
    expect(progressColor(-20)).toBe(progressColor(0));
    expect(progressColor(250)).toBe(progressColor(100));
    expect(progressColor(Number.NaN)).toBe(progressColor(0));
  });

  it("holds a finished ring for a moment", () => {
    expect(COMPLETE_HOLD_MS).toBeGreaterThan(0);
  });
});
