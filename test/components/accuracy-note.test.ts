import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: unknown }) => createElement("a", { href }, children as never),
}));

const { AccuracyNote, ProfileAccuracyProvider } = await import("@/components/analysis/accuracy-note");

const render = (value: Parameters<typeof ProfileAccuracyProvider>[0]["value"] | null) =>
  renderToStaticMarkup(
    value
      ? createElement(ProfileAccuracyProvider, { value, children: createElement(AccuracyNote) })
      : createElement(AccuracyNote),
  );

describe("AccuracyNote", () => {
  it("says the options are general and lists what to add, with a link to Store Setup", () => {
    const out = render({ level: "low", actions: ["Add your goals."] });
    expect(out).toContain("general");
    expect(out).toContain("Add your goals.");
    expect(out).toContain('href="/store-setup"');
  });

  it("uses softer wording when the profile is partly filled in", () => {
    expect(render({ level: "fair", actions: ["Add notes."] })).toContain("only as far as we know it");
  });

  it("shows at most three suggestions", () => {
    const out = render({ level: "low", actions: ["a1", "a2", "a3", "a4"] });
    expect(out).toContain("a3");
    expect(out).not.toContain("a4");
  });

  it("shows nothing when accuracy is good, when there is nothing to add, or without a provider", () => {
    expect(render({ level: "good", actions: [] })).toBe("");
    expect(render({ level: "fair", actions: [] })).toBe("");
    expect(render(null)).toBe("");
  });
});
