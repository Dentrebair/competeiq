import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CollapsibleSection, SectionCard, type SectionTone } from "@/components/ui/colored-section";

const TONES: SectionTone[] = ["evidence", "insight", "action", "deeper", "ask"];

describe("SectionCard", () => {
  it("shows the title and content, and a coloured icon", () => {
    const out = renderToStaticMarkup(createElement(SectionCard, { tone: "insight", title: "So what" }, "body text"));
    expect(out).toContain("So what");
    expect(out).toContain("body text");
    expect(out).toContain("text-sec-insight");
    expect(out).toContain("<svg");
  });

  it("puts an aside beside the title", () => {
    const out = renderToStaticMarkup(
      createElement(SectionCard, { tone: "action", title: "Do this", aside: createElement("span", null, "AI-written") }, "x"),
    );
    expect(out).toContain("AI-written");
  });

  it("gives every kind of section its own colour", () => {
    const colours = TONES.map((tone) => {
      const out = renderToStaticMarkup(createElement(SectionCard, { tone, title: "t" }, "x"));
      return /text-sec-(\w+)/.exec(out)?.[1];
    });
    expect(new Set(colours).size).toBe(TONES.length);
  });
});

describe("CollapsibleSection", () => {
  const render = (props: Record<string, unknown> = {}) =>
    renderToStaticMarkup(createElement(CollapsibleSection, { tone: "evidence", title: "Evidence", hint: "The numbers", ...props }, "inside"));

  it("is shut by default, showing its hint", () => {
    const out = render();
    expect(out).toContain("<details");
    expect(out).not.toMatch(/<details[^>]*\sopen/);
    expect(out).toContain("The numbers");
    expect(out).toContain("inside");
  });

  it("can start open", () => {
    expect(render({ defaultOpen: true })).toMatch(/<details[^>]*\sopen/);
  });

  it("is coloured by its tone", () => {
    expect(render({ tone: "deeper" })).toContain("text-sec-deeper");
    expect(render({ tone: "ask" })).toContain("text-sec-ask");
  });
});
