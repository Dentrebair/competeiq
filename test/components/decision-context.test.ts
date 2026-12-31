import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BrandContextNote, RatingNote } from "@/components/alerts/decision-context";
import type { DecisionProfile } from "@/lib/decision-context";
import { EMPTY_MERCHANT_PROFILE } from "@/lib/merchant-profile";

const writtenAt = "2026-09-01T00:00:00Z";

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

describe("RatingNote", () => {
  const note = (over: object) => html(createElement(RatingNote, { alert: { ai_available: true, facts: {}, ...over } as never }));

  it("says fixed rules decide, and owns up to the older alerts where that is not the whole story", () => {
    expect(note({})).toContain("Rated by fixed rules");
    expect(note({ ai_available: false })).toContain("never rated");
    expect(note({ facts: { lowered_from: "high" } })).toContain("Lowered from high to low, because AI found none of your main products");
  });
});

describe("BrandContextNote", () => {
  it("labels where each detail came from", () => {
    const out = html(createElement(BrandContextNote, { writtenAt, profile }));
    expect(out).toContain("Protect margin");
    expect(out).toContain("You stated");
    expect(out).toContain("Inferred, may be wrong");
  });

  it("says when Store Setup changed after the reading was written", () => {
    expect(html(createElement(BrandContextNote, { writtenAt, profile }))).toContain("saved after this was written");
    expect(html(createElement(BrandContextNote, { writtenAt: "2026-11-01T00:00:00Z", profile }))).not.toContain("saved after this was written");
  });

  it("admits the reading is general when there is no profile", () => {
    expect(html(createElement(BrandContextNote, { writtenAt, profile: null }))).toContain("general to the category");
  });
});
