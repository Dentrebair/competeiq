import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ProgressPanel, ProgressRing } from "@/components/ui/progress-ring";

const render = (props: Parameters<typeof ProgressRing>[0]) => renderToStaticMarkup(createElement(ProgressRing, props));

describe("ProgressRing", () => {
  it("shows the rounded percent and exposes it to assistive tech", () => {
    const out = render({ percent: 41.6 });
    expect(out).toContain("42%");
    expect(out).toContain('aria-valuenow="42"');
  });

  it("clamps the percent to 0–100", () => {
    expect(render({ percent: -5 })).toContain("0%");
    expect(render({ percent: 140 })).toContain("100%");
  });

  it("changes colour as it fills, and lets a finished state override it", () => {
    expect(render({ percent: 5 })).toContain("stroke:hsl(");
    expect(render({ percent: 5 })).not.toBe(render({ percent: 100 }).replace("100%", "5%"));
    expect(render({ percent: 100, color: "red" })).toContain("stroke:red");
  });

  it("only turns while work is in flight", () => {
    expect(render({ percent: 10, spinning: true })).toContain("animate-spin");
    expect(render({ percent: 10 })).not.toContain("animate-spin");
    expect(render({ percent: 100, spinning: true })).not.toContain("animate-spin");
  });
});

describe("ProgressPanel", () => {
  const panel = (props: Partial<Parameters<typeof ProgressPanel>[0]> = {}) =>
    renderToStaticMarkup(createElement(ProgressPanel, { percent: 40, title: "Working", ...props }));

  it("shows the title, detail and extra content with the ring", () => {
    const out = panel({ detail: "Step two", children: createElement("p", null, "extra") });
    expect(out).toContain("Working");
    expect(out).toContain("Step two");
    expect(out).toContain("extra");
    expect(out).toContain('role="progressbar"');
  });

  it("offers Stop only while it is running", () => {
    expect(panel({ onStop: () => {} })).toContain(">Stop<");
    expect(panel()).not.toContain(">Stop<");
    expect(panel({ onStop: () => {}, percent: 100 })).not.toContain(">Stop<");
  });
});
