import { describe, expect, it } from "vitest";

import { whatChanged, type MeasuredChange } from "@/lib/alert-facts";

const change = (over: Partial<MeasuredChange> = {}): MeasuredChange => ({
  event: null, signal_type: "sku_price_change", product_title: "House Blend", previous_price: 20, current_price: 16, delta_pct: -20, currency: "USD", facts: {}, ...over,
});
const none = { previous_price: null, current_price: null, delta_pct: null };

/** The one sentence every screen and message leads with. Written here, never by a model. */
describe("whatChanged", () => {
  it.each<[string, Partial<MeasuredChange>, string]>([
    ["a price cut", { event: "price_cut" }, "They cut the price of House Blend by 20%, from $20.00 to $16.00."],
    ["a price rise", { event: "price_rise", current_price: 22, delta_pct: 10 }, "They raised the price of House Blend by 10%, from $20.00 to $22.00."],
    ["a cut that lasted", { event: "price_cut_held" }, "House Blend has stayed 20% cheaper for at least two weeks, from $20.00 to $16.00."],
    ["one product on sale", { event: "promotion", signal_type: "promo_discount" }, "House Blend is on sale at 20% off, from $20.00 to $16.00."],
    ["several on sale", { event: "promotion", ...none, delta_pct: -25, facts: { product_count: 6, deepest_pct: 30 } as never }, "6 products went on sale together, typically 25% off and up to 30%."],
    ["a sell-out", { event: "sold_out", ...none }, "House Blend is sold out."],
    ["half the sizes gone", { event: "partly_sold_out", ...none, facts: { sizes_out: 2, sizes_total: 4 } as never }, "2 of 4 sizes or options of House Blend are sold out."],
    ["stock coming back", { event: "back_in_stock", ...none }, "House Blend is back in stock."],
    ["one new product", { event: "launch", ...none, current_price: 18 }, "They added a new product: House Blend, at $18.00."],
    ["one product gone", { event: "removal", ...none }, "House Blend is gone from their store."],
    ["several gone", { event: "removal", ...none, facts: { product_count: 3 } as never }, "3 products are gone from their store."],
  ])("says %s plainly", (_name, over, sentence) => {
    expect(whatChanged(change(over))).toBe(sentence);
  });

  it("reads alerts from before changes had a name", () => {
    expect(whatChanged(change())).toMatch(/^They cut the price/);
    expect(whatChanged(change({ signal_type: "promo_discount" }))).toMatch(/is on sale at 20% off/);
  });

  it("says nothing when too little was measured, so the saved text is used instead", () => {
    expect(whatChanged(change({ signal_type: "catalog_change", ...none }))).toBeNull();
    expect(whatChanged(change({ event: "price_cut", ...none }))).toBeNull();
    expect(whatChanged(change({ event: "price_cut", delta_pct: Number.NaN }))).toBeNull();
  });

  it("never writes a missing name or price into the sentence", () => {
    expect(whatChanged(change({ event: "sold_out", ...none, product_title: null }))).toBe("one of their products is sold out.");
  });
});
