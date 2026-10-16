import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AnalysisProgress, formatElapsed } from "@/components/analysis/analysis-progress";

const render = (run: { phases: string[]; writing: boolean; startedAt: number | null; stop?: () => void }, props: { label?: string } = {}) =>
  renderToStaticMarkup(createElement(AnalysisProgress, { run: { stop: () => {}, ...run }, ...props }));

describe("AnalysisProgress", () => {
  it("says it has started, and nothing more, before the model has reported a step", () => {
    const out = render({ phases: [], writing: false, startedAt: Date.now() });
    expect(out).toContain("Analysing this move");
    expect(out).toContain("Starting the analysis");
    expect(out).toContain("0:00");
    expect(out).toContain("Usually 30 to 40 seconds");
  });

  it("lists the steps the model has actually reached, in order", () => {
    const out = render({ phases: ["Analyzing the Deal", "Evaluating the Options"], writing: false, startedAt: Date.now() });
    expect(out).toContain("Analyzing the Deal");
    expect(out).toContain("Evaluating the Options");
    expect(out.indexOf("Analyzing the Deal")).toBeLessThan(out.indexOf("Evaluating the Options"));
    expect(out).not.toContain("Starting the analysis");
  });

  it("moves on to writing the options once the reasoning is done", () => {
    const out = render({ phases: ["Analyzing the Deal"], writing: true, startedAt: Date.now() });
    expect(out).toContain("Writing the options");
  });

  it("shows only the latest few steps, so a long reasoning does not grow the box", () => {
    const phases = ["One", "Two", "Three", "Four", "Five", "Six"];
    const out = render({ phases, writing: false, startedAt: Date.now() });
    expect(out).not.toContain(">One<");
    expect(out).not.toContain(">Two<");
    expect(out).toContain("Six");
  });

  it("admits when it is taking longer than usual", () => {
    expect(render({ phases: [], writing: false, startedAt: Date.now() - 80_000 })).toContain("taking longer than usual");
    expect(render({ phases: [], writing: false, startedAt: Date.now() - 80_000 })).not.toContain("Usually 30 to 40");
  });

  it("is announced politely to screen readers, with the elapsed time", () => {
    const out = render({ phases: [], writing: false, startedAt: Date.now() }, { label: "Going deeper" });
    expect(out).toContain('role="status"');
    expect(out).toContain('aria-live="polite"');
    expect(out).toContain("Going deeper");
  });
});

describe("formatElapsed", () => {
  it("formats minutes and seconds", () => {
    expect(formatElapsed(0)).toBe("0:00");
    expect(formatElapsed(7)).toBe("0:07");
    expect(formatElapsed(65)).toBe("1:05");
    expect(formatElapsed(600)).toBe("10:00");
  });

  it("never shows a negative or fractional time", () => {
    expect(formatElapsed(-4)).toBe("0:00");
    expect(formatElapsed(9.9)).toBe("0:09");
  });

  it("offers a way to stop", () => {
    expect(render({ phases: [], writing: false, startedAt: Date.now() })).toContain(">Stop<");
  });
});
