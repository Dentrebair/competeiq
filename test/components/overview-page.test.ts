// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { AtAGlance } from "@/components/overview/at-a-glance";
import { Guide } from "@/components/overview/guide";

afterEach(cleanup);
const glance = (over: Partial<Parameters<typeof AtAGlance>[0]> = {}) =>
  render(createElement(AtAGlance, { waiting: 3, smaller: 2, following: 1, limit: 2, lastCheck: null, ...over }));

describe("the four numbers", () => {
  it("each open the page behind them", () => {
    glance();
    const links = screen.getAllByRole("link").map((link) => [link.textContent, link.getAttribute("href")]);
    expect(links).toEqual([
      ["3Important changes", "/alerts"],
      ["2Smaller changes", "/alerts?show=smaller"],
      ["1 of 2Competitors followed", "/competitors"],
      ["Not yetLast check", "/competitors"],
    ]);
  });

  it("turn from red to green, and say so in words, once nothing is waiting", () => {
    glance();
    expect(screen.getByRole("link", { name: /Important changes/ }).className).toContain("bg-red-soft");
    cleanup();
    glance({ waiting: 0 });
    expect(screen.getByRole("link", { name: /All caught up/ }).className).toContain("bg-green-soft");
  });
});

describe("Guide", () => {
  it("explains the app in four short steps that lead somewhere", () => {
    render(createElement(Guide));
    const steps = within(screen.getAllByRole("list")[0]).getAllByRole("link");
    expect(steps).toHaveLength(4);
    for (const step of steps) {
      expect(step.getAttribute("href")).toMatch(/^\/(competitors|alerts)$/);
      expect(step.textContent!.split(/\s+/).length).toBeLessThanOrEqual(14);
    }
  });

  it("says what each colour asks of you", () => {
    render(createElement(Guide));
    const colours = within(screen.getByRole("list", { name: "What the colours mean" })).getAllByRole("listitem").map((item) => item.textContent);
    expect(colours).toEqual(["HighLook today", "MediumLook this week", "LowGood to know"]);
  });
});
