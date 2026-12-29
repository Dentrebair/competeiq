import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/feedback", () => ({ submitFeedback: vi.fn(), saveContextAnswer: vi.fn(), submitOptionChoice: vi.fn(), submitOptionOutcome: vi.fn() }));
vi.mock("@/components/chat-provider", () => ({ useChat: () => ({ openChat: vi.fn() }) }));

import { DailyBriefing } from "@/components/overview/briefing";
import type { Alert } from "@/lib/types/database";

const alert = {
  id: 1,
  created_at: "2026-10-19T10:00:00Z",
  competitor_name: "Acme",
  signal_type: "sku_price_change",
  severity: "high",
  ai_available: true,
  summary: "Cut the price. It undercuts the field.",
  impact: "Lands on your core range.",
  impact_score: 72,
  recommended_action: "Review the price of your 250g bag.",
  product_title: "250g bag",
  previous_price: 20,
  current_price: 18,
  currency: "USD",
  delta_pct: -10,
} as Alert;

const render = () =>
  renderToStaticMarkup(
    createElement(DailyBriefing, { rows: [{ alert, analysis: null }], generatedAt: null, profile: null, initialFeedback: [], initialOptionFeedback: [] }),
  );

describe("DailyBriefing", () => {
  it("shows the same decision chain as Alerts: severity vs impact, action, advisory and feedback", () => {
    const out = render();
    expect(out).toContain("72%");
    expect(out).toContain("Severity comes from fixed rules about the move");
    expect(out).toContain("Suggested response");
    expect(out).toContain("Review the price of your 250g bag.");
    expect(out).toContain("Nothing here changes your store");
    expect(out).toContain("Was this recommendation useful?");
  });

  it("admits a reading is general when there is no Store Setup", () => {
    expect(render()).toContain("general to the category");
  });
});
