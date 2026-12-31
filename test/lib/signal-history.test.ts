import { describe, expect, it } from "vitest";

import { signalCoverageByType } from "@/lib/signal-history";

const config = (competitor_id: string, over = {}) => ({ competitor_id, signal_type: "sku_price_change" as const, frequency_hours: 3, enabled: true, ...over });

describe("signalCoverageByType", () => {
  it("never shows a signal with nothing recorded as calm", () => {
    const manual = [{ id: "a", auto_check: false }];
    expect(signalCoverageByType([config("a")], manual, []).sku_price_change).toEqual({ state: "silent", cadence: "When you run a check" });
    expect(signalCoverageByType([config("a")], manual, [{ signal_type: "sku_price_change" }]).sku_price_change.state).toBe("collected");
  });

  it("shows the fastest competitor, and never more often than once a day", () => {
    const both = [{ id: "a", auto_check: false }, { id: "b", auto_check: true }];
    expect(signalCoverageByType([config("a"), config("b")], both, []).sku_price_change.cadence).toBe("Daily");
  });

  it("tells switched off apart from not built yet", () => {
    const coverage = signalCoverageByType([config("a", { enabled: false })], [{ id: "a", auto_check: true }], []);
    expect(coverage.sku_price_change).toEqual({ state: "off", cadence: null });
    expect(coverage.newsletter).toEqual({ state: "coming_soon", cadence: null });
  });
});
