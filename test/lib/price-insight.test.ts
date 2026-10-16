import { describe, expect, it } from "vitest";

import { pricePosition, priceSeries } from "@/lib/price-insight";
import type { Alert } from "@/lib/types/database";

const profile = { price_min: 40, price_max: 140, currency: "USD" };

describe("pricePosition", () => {
  it("places a price against the operator's range", () => {
    expect(pricePosition({ current_price: 30, currency: "USD" }, profile)?.tone).toBe("below");
    expect(pricePosition({ current_price: 90, currency: "USD" }, profile)?.tone).toBe("within");
    expect(pricePosition({ current_price: 200, currency: "usd" }, profile)?.tone).toBe("above");
  });

  it("says nothing it cannot know", () => {
    expect(pricePosition({ current_price: 90, currency: "USD" }, null)).toBeNull();
    expect(pricePosition({ current_price: null, currency: "USD" }, profile)).toBeNull();
    expect(pricePosition({ current_price: 90, currency: "EUR" }, profile)).toBeNull();
    expect(pricePosition({ current_price: 90, currency: "USD" }, { ...profile, price_min: null })).toBeNull();
  });
});

function priceAlert(id: number, at: string, previous: number, current: number, handle = "tee"): Alert {
  return {
    id,
    created_at: at,
    signal_type: "sku_price_change",
    competitor_id: "c1",
    product_handle: handle,
    previous_price: previous,
    current_price: current,
  } as unknown as Alert;
}

describe("priceSeries", () => {
  const a1 = priceAlert(1, "2026-10-01T00:00:00Z", 100, 90);
  const a2 = priceAlert(2, "2026-10-08T00:00:00Z", 90, 80);

  it("rebuilds oldest-first history for one product", () => {
    expect(priceSeries([a2, a1], a2)).toEqual([100, 90, 80]);
  });

  it("needs at least two changes to be worth drawing", () => {
    expect(priceSeries([a1], a1)).toBeNull();
  });

  it("ignores other products and non-price alerts", () => {
    const other = priceAlert(3, "2026-10-09T00:00:00Z", 10, 12, "hat");
    const promo = { ...a2, id: 4, signal_type: "promo_discount" } as unknown as Alert;
    expect(priceSeries([a1, a2, other, promo], a1)).toEqual([100, 90, 80]);
    expect(priceSeries([a1, other], other)).toBeNull();
  });
});
