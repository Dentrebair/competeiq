import { describe, expect, it } from "vitest";

import { isMonitored } from "@/lib/signals";

describe("isMonitored", () => {
  it("needs the signal to be on and something to collect it", () => {
    expect(isMonitored({ enabled: true, signal_type: "sku_price_change" })).toBe(true);
    expect(isMonitored({ enabled: false, signal_type: "sku_price_change" })).toBe(false);
  });

  it("does not count a switched-on signal that is still coming soon", () => {
    expect(isMonitored({ enabled: true, signal_type: "newsletter" })).toBe(false);
    expect(isMonitored({ enabled: true, signal_type: "website_change" })).toBe(false);
  });
});
