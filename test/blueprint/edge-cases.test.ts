import { describe, expect, it } from "vitest";

import { reportFacts } from "@/lib/blueprint/report";

import { hero, priced, product, report, rival, storefront } from "./helpers";

/**
 * The PRD's table of awkward stores (6.7), numbered as its checklist asks (BP-01 to BP-12).
 * Each one still has to give an owner something true, and say what it leaves out.
 *
 * One rule differs from the PRD on purpose: with a single readable competitor it asks for the
 * comparison to stop. Owners here may follow just one, so it goes ahead and says it is one store.
 */

const acme = (over: Parameters<typeof rival>[2] = {}) => rival("Acme", priced("Acme", [10, 20, 40, 160]), over);
const bolt = (over: Parameters<typeof rival>[2] = {}) => rival("Bolt", priced("Bolt", [12, 24, 48]), over);
const unread = (name: string, why: "blocked" | "failed" | "not_checked" | "empty") => rival(name, [], { read: null, unread: why });
const said = (made: ReturnType<typeof report>) => made.caveats.join("\n");

describe("Blueprint edge cases", () => {
  it("BP-01: one competitor can't be read, and the rest are still compared", () => {
    const made = report([acme(), bolt(), unread("Shut", "blocked")]);
    expect(made.rivals.filter((r) => r.compared).map((r) => r.name)).toEqual(["Acme", "Bolt"]);
    expect(said(made)).toContain("Shut does not share its product list publicly, so it is not in the comparison");
  });

  it("BP-02: only one can be read, which is a look at one store and not a market", () => {
    expect(said(report([acme(), unread("Gone", "failed")]))).toContain("Only one competitor could be compared");
  });

  it("BP-03: none can be read, so there are no prices to plan from", () => {
    const made = report([unread("Shut", "blocked"), unread("Gone", "failed")]);
    expect(made).toMatchObject({ rows: [], all: null, categories: [] });
    expect(said(made)).toMatch(/Shut.*\n.*Gone/);
  });

  it("BP-04: only part of a big store was read, so an empty range proves nothing", () => {
    expect(said(report([acme({ whole: false }), bolt()]))).toMatch(/Only part of Acme \(4 products\) was read, so an empty price range may just be one we did not read/);
  });

  it("BP-05: the owner's own store can't be read, and the competitors still are", () => {
    const made = report([acme(), bolt()], { stage: "early_live", own: null, heroes: [hero("House Blend")] });
    expect(made).toMatchObject({ own: null, positions: [], all: { products: 7 } });
    expect(said(made)).toContain("Your own store's products could not be read, so this compares competitors only");
  });

  it("BP-06: a home page can't be read, and the prices still count", () => {
    const made = report([acme({ storefront: null }), bolt()]);
    expect(made.rivals[0]).toMatchObject({ compared: true, storefront: null });
    expect(reportFacts(made)).not.toContain("Acme, on its website");
    expect(said(made)).toContain("Acme does not show a best-selling order we could read");
  });

  it("BP-07: nothing is on sale, which is no average rather than an average of 0%", () => {
    const made = report([acme(), bolt()]);
    expect(made.all).toMatchObject({ on_sale_pct: 0, average_discount_pct: null });
    expect(reportFacts(made)).not.toMatch(/by 0% on average/);
    expect(said(made)).toContain("None of the products compared were on sale");
  });

  it("BP-08: competitors sell in different currencies, and prices are never mixed", () => {
    const made = report([acme(), bolt({ currency: "EUR" })]);
    expect(made).toMatchObject({ currency: "USD", all: { products: 4 } });
    expect(said(made)).toContain("Bolt sells in another currency, so its prices are left out");
  });

  it("BP-09: everything at one store is sold out, which may mean it is closed for now", () => {
    const made = report([rival("Drops", priced("Drops", [30, 35], { inStock: false })), bolt()]);
    expect(made.rivals[0].figures?.sold_out_pct).toBe(100);
    expect(said(made)).toContain("Everything at Drops was sold out. It may be paused, taking pre-orders or between batches.");
  });

  it("BP-10: a product counts once, however many sizes it has", () => {
    // Sizes are folded into one product when a store is read, at its cheapest size.
    const made = report([rival("Single", [product("Everything Tee", 25, { type: "Shirts" })]), bolt()]);
    expect(made.rivals[0].figures).toMatchObject({ products: 1 });
    expect(made.all?.products).toBe(4);
  });

  it("BP-11: most of the niche is discounted, and the average is of what is on sale", () => {
    const sale = rival("Sale", [...priced("Sale", [20, 25], { discountPct: 40 }), product("Full price", 30)]);
    const made = report([sale, rival("Deal", priced("Deal", [22], { discountPct: 20 }))]);
    expect(made.all).toMatchObject({ on_sale_pct: 75, average_discount_pct: 33 });
    expect(said(made)).not.toContain("None of the products compared were on sale");
  });

  it("BP-12: an owner who sells the same thing sees where they stand, and nothing about anyone's sales", () => {
    const own = { products: priced("Mine", [18]), mayHaveMore: false, currency: "USD", storefront: storefront() };
    const made = report([acme(), bolt()], { stage: "early_live", own, heroes: [hero("Mine 1", "mine-1")] });
    expect(made.positions).toEqual([expect.objectContaining({ title: "Mine 1", price: 18, category: "Coffee" })]);
    expect(made.caveats[0]).toContain("No one outside a store can see its sales");
  });
});
