import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, title, children }: { href: string; title?: string; children: unknown }) =>
    createElement("a", { href, title }, children as never),
}));

const { BusinessFit, BusinessFitProvider } = await import("@/components/analysis/business-fit");

const render = (value: number | null) =>
  renderToStaticMarkup(
    value === null
      ? createElement(BusinessFit)
      : createElement(BusinessFitProvider, { value }, createElement(BusinessFit)),
  );

describe("BusinessFit", () => {
  it("shows the percent, with the explanation on hover and a link to Store Setup", () => {
    const out = render(70);
    expect(out).toContain("Business fit");
    expect(out).toContain("70%");
    expect(out).toContain('title="This score is based on your current business context"');
    expect(out).toContain('href="/store-setup"');
  });

  it("carries no explanatory text of its own", () => {
    const out = render(40);
    expect(out).not.toContain("To make them more accurate");
    expect(out).not.toContain("general");
  });

  it("shows 0% rather than hiding when nothing is known", () => {
    expect(render(0)).toContain("0%");
  });

  it("shows nothing without a provider", () => {
    expect(render(null)).toBe("");
  });
});
