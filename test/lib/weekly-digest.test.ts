import { describe, expect, it } from "vitest";

import { alertSurface } from "@/lib/alert-events";
import { alertMovement, alertTitle, severityReason } from "@/lib/alert-title";
import { priceSeries } from "@/lib/price-insight";
import { priceNotes } from "@/lib/timeline";
import type { Alert } from "@/lib/types/database";
import { WEEK_MS, weekStart, weeklyDigest } from "@/lib/weekly-digest";

let id = 0;
const alert = (over: Partial<Alert>): Alert =>
  ({
    id: ++id, created_at: "2026-12-23T12:00:00Z", competitor_name: "Rival", signal_type: "catalog_change", severity: "low",
    summary: "s", ai_available: true, is_read: false, product_title: "Tee", previous_price: null, current_price: null,
    delta_pct: null, currency: "USD", event: "launch", facts: {}, matched_product: null, move_channel: null, ...over,
  }) as Alert;

describe("where an alert goes", () => {
  it.each([
    [{ severity: "high" }, "attention"],
    [{ severity: "medium" }, "attention"],
    [{ severity: "low" }, "weekly"],
    [{ severity: "low", ai_available: false }, "attention"],
    [{ severity: "medium", event: "price_cut_held" }, "weekly"],
    [{ severity: "medium", event: null }, "attention"],
  ] as const)("%o", (over, expected) => expect(alertSurface(alert(over as Partial<Alert>))).toBe(expected));
});

describe("the weekly digest", () => {
  const start = weekStart(Date.parse("2026-12-23T12:00:00Z"));

  it("runs Monday to Sunday", () => {
    expect(new Date(start).toISOString()).toBe("2026-12-21T00:00:00.000Z");
    expect(weekStart(start)).toBe(start);
    expect(weekStart(start - 1)).toBe(start - WEEK_MS);
  });

  it("leaves out the first look at a store, on older alerts too", () => {
    const first = [alert({ event: "first_check" }), alert({ event: null, product_title: "Baseline established for 5 products" })];
    expect(weeklyDigest(first, start)).toEqual({ sections: [], important: 0 });
  });

  it("lists each quiet change once, counts the important ones, and leaves other weeks out", () => {
    const digest = weeklyDigest(
      [
        alert({}),
        alert({ event: "price_cut_held", severity: "medium" }),
        alert({ event: "sold_out", severity: "high", facts: { bestseller: true, times_sold_out_30d: 3 } }),
        alert({ event: "back_in_stock", facts: { bestseller: true } }),
        alert({ event: "price_cut", severity: "low", facts: { lowered_from: "high" } }),
        alert({ event: "first_check" }),
        alert({ event: "price_rise", severity: "high" }),
        alert({ created_at: "2026-12-28T00:00:00Z" }),
      ],
      start,
    );
    expect(digest.sections.map((s) => [s.title, s.alerts.length])).toEqual([
      ["Price cuts that lasted", 1],
      ["Likely bestsellers", 2],
      ["New products", 1],
      ["Other small changes", 1],
    ]);
    expect(digest.important).toBe(2);
  });
});

it("does not count a price cut that lasted as a second price change", () => {
  const cut = { signal_type: "sku_price_change", competitor_id: "c", product_handle: "tee", previous_price: 20, current_price: 16 } as const;
  const alerts = [
    alert({ ...cut, event: "price_cut", created_at: "2026-12-01T00:00:00Z" }),
    alert({ ...cut, event: "price_cut_held", created_at: "2026-12-16T00:00:00Z" }),
  ];
  expect(priceSeries(alerts, alerts[0])).toBeNull();
  expect(priceNotes(alerts)).toHaveLength(1);
});

describe("headlines", () => {
  it.each([
    [{ event: "sold_out" }, "Sold out: Tee"],
    [{ event: "partly_sold_out", facts: { sizes_out: 6, sizes_total: 10 } }, "6 of 10 options sold out: Tee"],
    [{ event: "promotion", signal_type: "promo_discount", product_title: "14 products", delta_pct: -20, facts: { product_count: 14, deepest_pct: 35 } }, "14 products on sale, up to 35% off"],
    [{ event: "promotion", signal_type: "promo_discount", delta_pct: -20 }, "20% off Tee"],
    [{ event: "launch" }, "New product: Tee"],
    [{ event: "removal", product_title: "3 products removed", facts: { product_count: 3 } }, "3 products removed"],
    [{ event: null, product_title: "3 products added, 1 removed" }, "3 products added, 1 removed"],
  ] as [Partial<Alert>, string][])("%o", (over, expected) => expect(alertTitle(alert(over))).toBe(expected));

  it("shows a stock change as before and after", () => {
    expect(alertMovement(alert({ event: "sold_out" }))).toBe("In stock → Sold out");
  });

  it("does not explain a lowered severity by the size of the move", () => {
    expect(severityReason(alert({ delta_pct: -30, signal_type: "sku_price_change", facts: { lowered_from: "high" } }))).toBe("not your products");
  });
});
