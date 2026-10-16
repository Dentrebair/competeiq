import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/onboarding", () => ({ addSuggestedCompetitors: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));

const { CompetitorPicker } = await import("@/components/store-setup/competitor-picker");

import type { CompetitorSuggestion } from "@/lib/types/database";

function suggestion(over: Partial<CompetitorSuggestion> & { id: string; domain: string }): CompetitorSuggestion {
  return {
    name: over.domain,
    url: `https://${over.domain}`,
    platform: "shopify",
    verified: true,
    evidence: { product_count: 120, price_min: 30, price_max: 150, currency: "USD" },
    rationale: "Sells similar wallets.",
    status: "suggested",
    match_score: 80,
    match_breakdown: [{ key: "categories", label: "Category overlap", score: 1, weight: 40, note: "Shares 2 of your 2 category terms" }],
    compat: {
      status: "ok",
      reasons: [],
      evidence: { sampled: 50, pricedCount: 50, onSaleCount: 3, availabilityExposed: true },
    },
    created_at: "t",
    updated_at: "t",
    ...over,
  };
}

const base = {
  rejected: [],
  belowThreshold: 0,
  hasSearched: true,
  openSlots: 2,
  searching: false,
  onSearchAgain: () => {},
  onAdded: () => {},
};

const html = (props: Partial<ComponentProps<typeof CompetitorPicker>>) =>
  renderToStaticMarkup(createElement(CompetitorPicker, { ...base, suggestions: [], ...props }));

describe("CompetitorPicker states", () => {
  it("lists matches with their score, highest first as given, and states the slot limit", () => {
    const out = html({
      suggestions: [
        suggestion({ id: "1", domain: "close.example", match_score: 86 }),
        suggestion({ id: "2", domain: "okay.example", match_score: 52 }),
      ],
    });
    expect(out).toContain("2 competitors match your business");
    expect(out).toContain("86% match");
    expect(out).toContain("0 of 2 selected");
    expect(out.indexOf("close.example")).toBeLessThan(out.indexOf("okay.example"));
    expect(out).toContain("Why 86%?");
  });

  it("flags an unscored legacy suggestion instead of inventing a score", () => {
    const out = html({ suggestions: [suggestion({ id: "1", domain: "old.example", match_score: null, match_breakdown: [] })] });
    expect(out).toContain("Not scored");
  });

  it("shows a bot-protection warning on the card", () => {
    const out = html({
      suggestions: [suggestion({ id: "1", domain: "warn.example", compat: { status: "warning", reasons: ["Looks bot-protected."] } })],
    });
    expect(out).toContain("Looks bot-protected.");
  });

  it("explains a full free tier and disables selection", () => {
    const out = html({ openSlots: 0, suggestions: [suggestion({ id: "1", domain: "a.example" })] });
    expect(out).toContain("reached the free-tier limit");
    expect(out).toMatch(/<input[^>]*disabled[^>]*type="checkbox"|<input[^>]*type="checkbox"[^>]*disabled/);
  });

  it("explains an empty search, with the way forward", () => {
    const out = html({ suggestions: [], hasSearched: true, rejected: [{ domain: "woo.example", reason: "Not a Shopify store." }] });
    expect(out).toContain("No store matched well enough");
    expect(out).toContain("Search again");
    expect(out).toContain("Add a competitor by URL");
    expect(out).toContain("woo.example");
    expect(out).toContain("Not a Shopify store.");
  });

  it("says how many were set aside below the threshold", () => {
    const out = html({ belowThreshold: 3, suggestions: [suggestion({ id: "1", domain: "a.example" })] });
    expect(out).toContain("3 more stores were below a 40% match");
  });

  it("shows progress while searching, and nothing before any search", () => {
    expect(html({ searching: true })).toContain("Finding competitors");
    expect(html({ hasSearched: false })).toBe("");
  });
});
