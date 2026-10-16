import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DiscoveryProgress, formatElapsed } from "@/components/discovery/discovery-progress";
import type { ActivityLine } from "@/components/discovery/use-discovery";

const base = {
  percent: 0,
  label: "Starting",
  round: null as number | null,
  rounds: null as number | null,
  activity: [] as ActivityLine[],
  startedAt: Date.now() as number | null,
  suggestions: [] as never[],
};
const render = (state: Partial<typeof base> = {}) =>
  renderToStaticMarkup(createElement(DiscoveryProgress, { state: { ...base, ...state } as never, onStop: () => {} }));

describe("DiscoveryProgress", () => {
  it("shows the percent in the ring and the current step", () => {
    const out = render({ percent: 42, label: "Checking 6 stores" });
    expect(out).toContain("42%");
    expect(out).toContain("Checking 6 stores");
    expect(out).toContain("0:00");
  });

  it("shows the ring's arc in proportion to the percent", () => {
    const circumference = 2 * Math.PI * 25;
    expect(render({ percent: 50 })).toContain(`stroke-dashoffset="${circumference * 0.5}"`);
    expect(render({ percent: 100 })).toContain('stroke-dashoffset="0"');
  });

  it("lists only the latest activity, in order", () => {
    const activity = Array.from({ length: 9 }, (_, i) => ({ text: `line ${i}`, tone: "info" as const }));
    const out = render({ activity });
    expect(out).not.toContain("line 2<");
    expect(out).toContain("line 3");
    expect(out.indexOf("line 3")).toBeLessThan(out.indexOf("line 8"));
  });

  it("only mentions rounds once there is more than one", () => {
    expect(render({ round: 1, rounds: 1 })).not.toContain("Round");
    expect(render({ round: 2, rounds: 3 })).toContain("Round 2 of up to 3");
  });

  it("offers Cancel with nothing found yet, and keeping results once there are some", () => {
    expect(render()).toContain("Cancel");
    const out = render({ suggestions: [{ id: "1" }] as never });
    expect(out).toContain("Stop here and keep these");
    expect(out).not.toContain("Cancel");
  });
});

describe("formatElapsed", () => {
  it("formats minutes and seconds", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(65)).toBe("1:05");
    expect(formatElapsed(-3)).toBe("0:00");
  });
});
