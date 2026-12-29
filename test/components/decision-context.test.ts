import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { AdvisoryNote, BrandContextNote, ScoreExplainer, SuggestedAction } from "@/components/alerts/decision-context";
import type { DecisionProfile } from "@/lib/decision-context";
import { EMPTY_MERCHANT_PROFILE } from "@/lib/merchant-profile";
import type { Alert } from "@/lib/types/database";

const alert = (over: Partial<Alert> = {}): Alert =>
  ({
    id: 1,
    created_at: "2026-09-01T00:00:00Z",
    ai_available: true,
    severity: "high",
    impact: "Lands on your core range.",
    impact_score: 72,
    recommended_action: "Review the price of your 250g bag.",
    ...over,
  }) as Alert;

const profile: DecisionProfile = {
  name: "Acme",
  catalogue_source: "inferred",
  categories: ["coffee"],
  product_count: null,
  price_min: null,
  price_max: null,
  currency: null,
  audience: null,
  positioning: null,
  priorities: "Protect margin",
  notes: null,
  margin_limits: null,
  stock_constraints: null,
  target_customer: null,
  updated_at: "2026-10-01T00:00:00Z",
  ...EMPTY_MERCHANT_PROFILE,
};

const html = (node: ReturnType<typeof createElement>) => renderToStaticMarkup(node);

describe("ScoreExplainer", () => {
  it("separates severity from business impact", () => {
    const out = html(createElement(ScoreExplainer, { alert: alert() }));
    expect(out).toContain("72%");
    expect(out).toContain("Severity comes from fixed rules about the move");
  });

  it("says an unscored alert was not scored, instead of showing nothing or a low score", () => {
    const out = html(createElement(ScoreExplainer, { alert: alert({ impact_score: null }) }));
    expect(out).toContain("not scored");
    expect(out).not.toContain("0%");
  });
});

describe("BrandContextNote", () => {
  it("labels where each detail came from", () => {
    const out = html(createElement(BrandContextNote, { alert: alert(), profile }));
    expect(out).toContain("Protect margin");
    expect(out).toContain("You stated");
    expect(out).toContain("Inferred, may be wrong");
  });

  it("says when Store Setup changed after the alert was read", () => {
    expect(html(createElement(BrandContextNote, { alert: alert(), profile }))).toContain("saved after this alert");
  });

  it("admits the reading is general when there is no profile", () => {
    expect(html(createElement(BrandContextNote, { alert: alert(), profile: null }))).toContain("general to the category");
  });

  it("renders nothing beside a reading that does not exist", () => {
    expect(html(createElement(BrandContextNote, { alert: alert({ impact: null }), profile }))).toBe("");
  });
});

describe("SuggestedAction", () => {
  it("shows the action", () => {
    expect(html(createElement(SuggestedAction, { alert: alert() }))).toContain("Review the price");
  });

  it("tells a failed interpretation apart from no action being warranted", () => {
    const failed = html(createElement(SuggestedAction, { alert: alert({ recommended_action: null, ai_available: false }) }));
    const none = html(createElement(SuggestedAction, { alert: alert({ recommended_action: null }) }));
    expect(failed).toContain("did not complete");
    expect(none).toContain("No single action is recommended");
  });
});

describe("AdvisoryNote", () => {
  it("names the unknowns and says nothing is changed", () => {
    const out = html(createElement(AdvisoryNote));
    expect(out).toContain("margin or stock");
    expect(out).toContain("same product");
    expect(out).toContain("Nothing here changes your store");
  });
});
