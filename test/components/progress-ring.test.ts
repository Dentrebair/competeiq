import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ProgressRing } from "@/components/ui/progress-ring";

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
    expect(render({ percent: 5 })).toContain("--sev-critical");
    expect(render({ percent: 100 })).toContain("--sev-low");
    expect(render({ percent: 100, color: "red" })).toContain("stroke:red");
  });

  it("only turns while work is in flight", () => {
    expect(render({ percent: 10, spinning: true })).toContain("animate-spin");
    expect(render({ percent: 10 })).not.toContain("animate-spin");
  });
});
