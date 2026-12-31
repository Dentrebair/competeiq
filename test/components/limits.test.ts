import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { CollectionHealth } from "@/components/alerts/collection-health";
import { Meter } from "@/components/ui/meter";
import type { Competitor, SignalConfig } from "@/lib/types/database";

const text = (node: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(node)
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("Meter", () => {
  it("says how much is used in words, so the bar is not the only way to know", () => {
    expect(text(createElement(Meter, { hue: "blue", label: "Checks", used: 2, limit: 4 }))).toContain("2 of 4 used");
    expect(text(createElement(Meter, { hue: "blue", label: "AI", used: 0.4, limit: 3, money: true }))).toContain("$0.40 of $3.00 used");
  });

  it("says when nothing is left, and never draws past the end", () => {
    const out = renderToStaticMarkup(createElement(Meter, { hue: "blue", label: "Checks", used: 5, limit: 4 }));
    expect(out).toContain("none left");
    expect(out).toContain("width:100%");
  });

  it("calls a limit of 0 switched off instead of used up", () => {
    const out = text(createElement(Meter, { hue: "blue", label: "Review briefs", used: 0, limit: 0 }));
    expect(out).toContain("Not switched on");
    expect(out).not.toContain("none left");
  });
});

describe("CollectionHealth", () => {
  const config = (signal_type: string, over = {}) => ({ competitor_id: "a", signal_type, enabled: true, last_run_at: "2026-12-30T08:00:00Z", last_error: null, ...over }) as SignalConfig;
  const show = (scope_mode: string, configs: SignalConfig[]) =>
    text(createElement(CollectionHealth, { competitors: [{ id: "a", name: "Acme", scope_mode } as Competitor], configs }));

  it("says nothing while checks work, or before there has been one", () => {
    expect(show("count", [config("sku_price_change"), config("promo_discount", { last_run_at: null })])).toBe("");
  });

  it("does not let a failed check pass for a quiet day", () => {
    expect(show("count", [config("sku_price_change", { last_error: "x" })])).toContain("The last check of Acme didn");
  });

  it("leaves out what the owner's choice of products can't report, or what is switched off", () => {
    expect(show("count", [config("catalog_change", { last_error: "x" }), config("sku_price_change", { enabled: false, last_error: "x" })])).toBe("");
  });
});
