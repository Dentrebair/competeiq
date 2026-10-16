import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AnalysisProgress, analysisPercent, formatElapsed } from "@/components/analysis/analysis-progress";

const render = (run: { phases: string[]; writing: boolean; startedAt: number | null }, props: { label?: string } = {}) =>
  renderToStaticMarkup(createElement(AnalysisProgress, { run: { stop: () => {}, ...run }, ...props }));

describe("AnalysisProgress", () => {
  it("shows a ring with a percent, one line about what it is on, and Stop", () => {
    const out = render({ phases: [], writing: false, startedAt: Date.now() });
    expect(out).toContain("Working out your options");
    expect(out).toContain("Getting started");
    expect(out).toContain('role="progressbar"');
    expect(out).toContain("%");
    expect(out).toContain(">Stop<");
  });

  it("shows only the model's latest step, not a growing list", () => {
    const out = render({ phases: ["Analyzing the Deal", "Evaluating the Options"], writing: false, startedAt: Date.now() });
    expect(out).toContain("Evaluating the Options");
    expect(out).not.toContain("Analyzing the Deal");
  });

  it("says it is writing once the reasoning is done", () => {
    expect(render({ phases: ["Analyzing the Deal"], writing: true, startedAt: Date.now() })).toContain("Writing the options");
  });

  it("uses a custom label", () => {
    expect(render({ phases: [], writing: false, startedAt: Date.now() }, { label: "Going deeper" })).toContain("Going deeper");
  });

  it("no longer carries the long reassurance text", () => {
    const out = render({ phases: [], writing: false, startedAt: Date.now() });
    expect(out).not.toContain("Usually 30 to 40 seconds");
  });
});

describe("analysisPercent", () => {
  it("starts above zero and only ever rises with time", () => {
    const values = [0, 5, 10, 20, 40, 90].map((s) => analysisPercent(s, 0, false));
    expect(values[0]).toBeGreaterThanOrEqual(1);
    expect([...values].sort((a, b) => a - b)).toEqual(values);
  });

  it("never reaches 100, however long it takes", () => {
    expect(analysisPercent(10_000, 9, true)).toBeLessThan(100);
  });

  it("is pushed forward by reasoning steps and by writing", () => {
    expect(analysisPercent(2, 3, false)).toBeGreaterThan(analysisPercent(2, 0, false));
    expect(analysisPercent(2, 0, true)).toBeGreaterThanOrEqual(85);
  });
});

describe("formatElapsed", () => {
  it("formats minutes and seconds", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(75)).toBe("1:15");
    expect(formatElapsed(-4)).toBe("0:00");
  });
});
