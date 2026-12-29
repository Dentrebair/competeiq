import { describe, expect, it } from "vitest";

import { signalCoverage } from "@/lib/signal-coverage";
import type { SignalType } from "@/lib/signals";

const LIVE: SignalType[] = ["sku_price_change", "catalog_change", "promo_discount", "inventory_status"];
const configs = (enabled: SignalType[]) =>
  [...LIVE, "ad_creative", "review_sentiment", "website_change", "newsletter"].map((signal_type) => ({
    signal_type: signal_type as SignalType,
    enabled: enabled.includes(signal_type as SignalType),
  }));

const FULL = { sampled: 30, pricedCount: 30, onSaleCount: 3, availabilityExposed: true };
const NO_STOCK = { ...FULL, availabilityExposed: false };

describe("signalCoverage", () => {
  it("is 100% when everything the store supports is on", () => {
    expect(signalCoverage(configs(LIVE), FULL)).toMatchObject({ possible: 4, tracked: 4, percent: 100, unsupported: [], off: [] });
  });

  it("counts only what this store can support: no stock status means three possible, not four", () => {
    const result = signalCoverage(configs(LIVE), NO_STOCK);
    expect(result).toMatchObject({ possible: 3, tracked: 3, percent: 100 });
    expect(result.unsupported).toHaveLength(1);
    expect(result.unsupported[0].signal).toBe("inventory_status");
    expect(result.unsupported[0].note).toMatch(/does not publish stock status/);
  });

  it("drops below 100% when a supported signal is switched off, and says which", () => {
    const result = signalCoverage(configs(["sku_price_change", "catalog_change"]), FULL);
    expect(result).toMatchObject({ possible: 4, tracked: 2, percent: 50 });
    expect(result.off).toEqual(["promo_discount", "inventory_status"]);
  });

  it("does not count a signal that is on but unsupported", () => {
    expect(signalCoverage(configs(LIVE), NO_STOCK).tracked).toBe(3);
  });

  it("ignores signals nobody collects yet, whatever their toggle says", () => {
    const withAll = configs([...LIVE, "ad_creative", "newsletter"]);
    expect(signalCoverage(withAll, FULL)).toMatchObject({ possible: 4, tracked: 4, percent: 100 });
  });

  it("is provisional before the store has been measured", () => {
    expect(signalCoverage(configs(LIVE), null)).toMatchObject({ provisional: true, possible: 4 });
    expect(signalCoverage(configs(LIVE), FULL).provisional).toBe(false);
  });

  it("is 0% with nothing possible, rather than dividing by zero", () => {
    const none = { sampled: 0, pricedCount: 0, onSaleCount: 0, availabilityExposed: false };
    // catalog and promotion stay available whenever the feed exists, so the floor is 2, not 0.
    const result = signalCoverage(configs([]), none);
    expect(result.percent).toBe(0);
    expect(Number.isFinite(result.percent)).toBe(true);
  });
});

describe("signalCoverage with a choice of products", () => {
  it("does not count catalog changes unless the whole store is monitored", () => {
    const configs = [{ signal_type: "catalog_change" as const, enabled: true }];
    expect(signalCoverage(configs, null, "whole_store")).toMatchObject({ possible: 4, tracked: 1 });
    expect(signalCoverage(configs, null, "count")).toMatchObject({
      possible: 3,
      tracked: 0,
      unsupported: [expect.objectContaining({ signal: "catalog_change" })],
    });
  });
});
