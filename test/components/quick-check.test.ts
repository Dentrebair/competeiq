import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/onboarding", () => ({
  addSuggestedCompetitors: vi.fn(),
  discoverFromInput: vi.fn(),
  suggestCompetitors: vi.fn(),
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));

const { QuickCheck } = await import("@/components/overview/quick-check");

describe("QuickCheck", () => {
  it("offers one box for a website or a description, and nothing to read until it is used", () => {
    const out = renderToStaticMarkup(
      createElement(QuickCheck, { openSlots: 2, savedStoreLabel: null, initialSuggestions: [] }),
    );
    expect(out).toContain("Find competitors worth watching");
    expect(out).toContain("Your website address, or a description of your business");
    expect(out).toContain("disabled");
    expect(out).not.toContain("Use my saved store");
    expect(out).not.toContain("competitors match");
  });

  it("offers to reuse the saved store profile when there is one", () => {
    const out = renderToStaticMarkup(
      createElement(QuickCheck, { openSlots: 2, savedStoreLabel: "Mine", initialSuggestions: [] }),
    );
    expect(out).toContain("Use my saved store (Mine)");
  });

  it("stays visible with no free slots, and says why adding is unavailable", () => {
    const out = renderToStaticMarkup(
      createElement(QuickCheck, { openSlots: 0, savedStoreLabel: null, initialSuggestions: [] }),
    );
    expect(out).toContain("Find competitors worth watching");
    expect(out).toContain("free-tier competitor slots are all in use");
  });
});
