import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/feedback", () => ({ submitFeedback: vi.fn(), saveContextAnswer: vi.fn(), submitOptionChoice: vi.fn(), submitOptionOutcome: vi.fn() }));

import { CollectionHealth } from "@/components/alerts/collection-health";
import { SuggestedResponse } from "@/components/alerts/suggested-response";
import { Meter } from "@/components/ui/meter";
import type { Alert, Competitor, SignalConfig } from "@/lib/types/database";

const text = (node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(node)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("Meter", () => {
  it("says how much is used in words, so the bar is not the only way to know", () => {
    expect(text(createElement(Meter, { label: "Checks", used: 2, limit: 4 }))).toContain("2 of 4 used");
    expect(text(createElement(Meter, { label: "AI", used: 0.4, limit: 3, money: true }))).toContain("$0.40 of $3.00 used");
  });

  it("says when nothing is left, and never draws past the end", () => {
    const out = renderToStaticMarkup(createElement(Meter, { label: "Checks", used: 5, limit: 4 }));
    expect(out).toContain("none left");
    expect(out).toContain("width:100%");
  });

  it("calls a limit of 0 switched off instead of used up", () => {
    const out = text(createElement(Meter, { label: "Review briefs", used: 0, limit: 0 }));
    expect(out).toContain("Not switched on");
    expect(out).not.toContain("none left");
  });
});

describe("SuggestedResponse", () => {
  const alert = (over: Partial<Alert>) => ({ id: 1, ai_available: true, recommended_action: null, move_channel: null, ...over }) as Alert;
  const show = (over: Partial<Alert>, brief = false) => text(createElement(SuggestedResponse, { alert: alert(over), feedback: undefined, onFeedback: vi.fn(), brief }));

  it("asks whether a suggestion was useful, with what we cannot know beside it", () => {
    const out = show({ recommended_action: "Send a bundle." });
    expect(out).toContain("does not know your margin or stock");
    expect(out).toContain("Was this recommendation useful?");
    expect(show({ recommended_action: "Send a bundle." }, true)).toContain("Check your own margin and stock first");
  });

  it("does not ask about a suggestion that was never made", () => {
    expect(show({})).toContain("No single action is recommended");
    expect(show({})).not.toContain("useful?");
    expect(show({ ai_available: false })).not.toContain("useful?");
  });
});

describe("CollectionHealth", () => {
  const config = (signal_type: string, over = {}) => ({ competitor_id: "a", signal_type, enabled: true, last_run_at: "2026-12-30T08:00:00Z", last_error: null, ...over }) as SignalConfig;
  const four = ["sku_price_change", "catalog_change", "promo_discount", "inventory_status"];
  const show = (scope_mode: string, configs: SignalConfig[]) =>
    text(createElement(CollectionHealth, { competitors: [{ id: "a", scope_mode } as Competitor], configs }));

  it("counts only what the owner's choice of products can report", () => {
    expect(show("whole_store", four.map((s) => config(s)))).toContain("Signals on 4 Manage");
    // New and removed products need the whole store, so that signal is neither on nor off here.
    expect(show("count", four.map((s) => config(s)))).toContain("Signals on 3 Manage");
    expect(show("count", [config("sku_price_change"), config("promo_discount", { enabled: false })])).toContain("Signals on 1 Signals off 2");
  });

  it("does not call an account healthy before anything was checked, or while something fails", () => {
    expect(show("count", [config("sku_price_change", { last_run_at: null })])).toContain("Waiting for the first check");
    expect(show("count", [config("sku_price_change", { last_error: "x" })])).toContain("1 of 1 signals failed at the last check");
  });
});
