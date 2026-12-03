import { describe, expect, it } from "vitest";

import { alertsInBucket, buckets, filterTimeline, priceNotes, timelineAlerts, weekStartKey } from "@/lib/timeline";
import type { Alert } from "@/lib/types/database";

const NOW = Date.parse("2026-10-20T12:00:00Z");

let id = 0;
const alert = (over: Partial<Alert>): Alert =>
  ({
    id: ++id,
    created_at: "2026-10-19T10:00:00Z",
    signal_type: "sku_price_change",
    product_handle: "bag",
    product_title: "250g bag",
    product_url: null,
    currency: "USD",
    previous_price: 20,
    current_price: 18,
    ...over,
  }) as Alert;

describe("timelineAlerts", () => {
  it("keeps live signals and drops coming-soon or unknown ones", () => {
    const kept = timelineAlerts([
      alert({ signal_type: "sku_price_change" }),
      alert({ signal_type: "website_change" }),
      alert({ signal_type: "newsletter" }),
      alert({ signal_type: "mystery" as never }),
    ]);
    expect(kept.map((a) => a.signal_type)).toEqual(["sku_price_change"]);
  });
});

describe("filterTimeline", () => {
  const alerts = [
    alert({ created_at: "2026-10-19T00:00:00Z" }),
    alert({ created_at: "2026-09-01T00:00:00Z", signal_type: "catalog_change" }),
    alert({ created_at: "2026-06-01T00:00:00Z" }),
  ];

  it("filters by range, newest first", () => {
    expect(filterTimeline(alerts, { range: "30d", now: NOW })).toHaveLength(1);
    expect(filterTimeline(alerts, { range: "90d", now: NOW })).toHaveLength(2);
    const all = filterTimeline(alerts, { range: "all", now: NOW });
    expect(all.map((a) => a.created_at)).toEqual([...all.map((a) => a.created_at)].sort().reverse());
  });
});

describe("buckets", () => {
  it("makes 30 daily buckets and keeps empty days", () => {
    const out = buckets([alert({ created_at: "2026-10-19T10:00:00Z" })], "30d", NOW);
    expect(out).toHaveLength(30);
    expect(out.at(-1)?.key).toBe("2026-10-20");
    expect(out.find((b) => b.key === "2026-10-19")?.total).toBe(1);
    expect(out.filter((b) => b.total === 0)).toHaveLength(29);
  });

  it("groups weeks from Monday, counting by signal", () => {
    expect(weekStartKey("2026-10-20")).toBe("2026-10-19");
    expect(weekStartKey("2026-10-18")).toBe("2026-10-12");
    const out = buckets(
      [alert({ created_at: "2026-10-19T10:00:00Z" }), alert({ created_at: "2026-10-20T09:00:00Z", signal_type: "catalog_change" })],
      "90d",
      NOW,
    );
    const last = out.at(-1)!;
    expect(last).toMatchObject({ key: "2026-10-19", unit: "week", total: 2 });
    expect(last.bySignal).toEqual({ sku_price_change: 1, catalog_change: 1 });
  });

  it("starts 'all' at the first recorded alert and does not invent earlier weeks", () => {
    const out = buckets([alert({ created_at: "2026-10-05T10:00:00Z" })], "all", NOW);
    expect(out[0].key).toBe("2026-10-05");
    expect(out).toHaveLength(3);
  });
});

describe("alertsInBucket", () => {
  const a = alert({ created_at: "2026-10-19T10:00:00Z" });
  const b = alert({ created_at: "2026-10-22T10:00:00Z" });
  const c = alert({ created_at: "2026-10-12T10:00:00Z" });

  it("returns a day's alerts for a daily bar", () => {
    expect(alertsInBucket([a, b, c], { key: "2026-10-19", unit: "day" })).toEqual([a]);
  });

  it("returns the whole Monday-to-Sunday week for a weekly bar, newest first", () => {
    expect(alertsInBucket([c, a, b], { key: "2026-10-19", unit: "week" })).toEqual([b, a]);
  });
});

describe("priceNotes", () => {
  it("lists price moves and leaves out other signals and incomplete changes", () => {
    const notes = priceNotes([
      alert({ previous_price: 20, current_price: 18 }),
      alert({ previous_price: null }),
      alert({ signal_type: "catalog_change" }),
    ]);
    expect(notes).toEqual([{ title: "250g bag", before: 20, after: 18, currency: "USD" }]);
  });
});
