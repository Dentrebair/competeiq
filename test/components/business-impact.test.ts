import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BusinessImpact } from "@/components/analysis/business-impact";

const render = (score: number | null | undefined) => renderToStaticMarkup(createElement(BusinessImpact, { score }));

describe("BusinessImpact", () => {
  it("shows the percent, with the explanation on hover", () => {
    const out = render(72);
    expect(out).toContain("Business impact");
    expect(out).toContain("72%");
    expect(out).toContain('title="This score is based on your current business context"');
  });

  it("shows 0%, which is a real score, rather than hiding it", () => {
    expect(render(0)).toContain("0%");
  });

  it("shows nothing for an alert that was not scored", () => {
    expect(render(null)).toBe("");
    expect(render(undefined)).toBe("");
    expect(render(Number.NaN)).toBe("");
  });

  it("clamps and rounds", () => {
    expect(render(140)).toContain("100%");
    expect(render(41.6)).toContain("42%");
  });

  it("carries no explanatory text of its own", () => {
    expect(render(50)).not.toMatch(/accurate|general|Store Setup/);
  });
});
