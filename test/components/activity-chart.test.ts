import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ActivityChart } from "@/components/competitors/activity-chart";
import type { Alert } from "@/lib/types/database";

const NOW = Date.parse("2026-10-20T12:00:00Z");
let id = 0;
const alert = (over: Partial<Alert>): Alert =>
  ({
    id: ++id,
    created_at: "2026-10-19T10:00:00Z",
    competitor_name: "Acme",
    signal_type: "sku_price_change",
    severity: "high",
    ai_available: true,
    summary: "Cut the price. It undercuts the field.",
    product_handle: "bag",
    product_title: "250g bag",
    product_url: null,
    currency: "USD",
    previous_price: 20,
    current_price: 18,
    delta_pct: -10,
    ...over,
  }) as Alert;

const render = (alerts: Alert[], autoCheck = true) =>
  renderToStaticMarkup(createElement(ActivityChart, { competitor: "Acme", alerts, now: NOW, autoCheck }));

describe("ActivityChart", () => {
  it("says nothing is recorded, and that it is not backfilled, with no alerts", () => {
    const out = render([]);
    expect(out).toContain("No changes have been recorded for Acme yet");
    expect(out).toContain("nothing is filled in from before");
    expect(out).not.toContain("<button type=\"button\" aria-pressed=\"false\" aria-label");
  });

  it("makes a bar for each period with changes, with hover details that include price moves", () => {
    const out = render([alert({}), alert({ created_at: "2026-10-19T14:00:00Z", previous_price: 18, current_price: 16 })]);
    expect(out).toContain('role="tooltip"');
    expect(out).toContain("2 recorded changes");
    expect(out).toContain("250g bag");
    expect(out).toContain("$20.00");
    expect(out).toContain("$16.00");
    expect(out).toContain("Click to see the changes");
  });

  it("keeps details closed until a bar is clicked", () => {
    expect(render([alert({})])).not.toContain("Open in Alerts for the analysis");
  });

  it("makes empty periods non-interactive gaps with a plain label", () => {
    const out = render([alert({})]);
    expect(out).toContain("no recorded change");
  });

  it("states that a quiet stretch is not proof nothing changed", () => {
    expect(render([alert({})])).toContain("not proof nothing changed");
  });

  it("says why the history has gaps while automatic checks are off", () => {
    expect(render([alert({})], false)).toContain("Automatic checks are off");
    expect(render([alert({})], true)).not.toContain("Automatic checks are off");
  });
});
