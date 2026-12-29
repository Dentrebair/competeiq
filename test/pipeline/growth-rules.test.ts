import { describe, expect, it } from "vitest";

import { confirmRemovals, evaluateGrowth, sameCategory, type GrowthInput } from "@/lib/pipeline/growth-rules";
import type { RunScope } from "@/lib/pipeline/run-scope";
import {
  alertRow,
  baselineRows,
  interpretationRequest,
  type ApifyProduct,
  type BaselineEntry,
} from "@/lib/pipeline/signal-evaluation";

const COMPETITOR = { id: "c1", name: "Rival" };
/** A large monitored set, where no product is special by itself. */
const LARGE: RunScope = { mode: "count", version: 1, chosen: 100, handles: [], read_by: "catalogue", read_limit: 100 };
const PICKED: RunScope = { ...LARGE, mode: "specific", chosen: 1, handles: ["p0"] };

const product = (handle: string, over: Partial<ApifyProduct> = {}): ApifyProduct => ({
  url: `https://rival.example/products/${handle}`,
  title: handle,
  priceMin: 20,
  compareAtPrice: null,
  currency: "USD",
  available: true,
  fullyOutOfStock: false,
  productType: "Coffee",
  ...over,
});
const onSale = (handle: string, pct: number, over: Partial<ApifyProduct> = {}) =>
  product(handle, { priceMin: 100 - pct, compareAtPrice: 100, ...over });
const sizes = (out: number, total: number) => ({
  variants: Array.from({ length: total }, (_, i) => ({ title: `S${i}`, price: 20, available: i >= out })),
  fullyOutOfStock: out === total,
  available: out < total,
});

const baselineOf = (products: ApifyProduct[]): BaselineEntry[] => baselineRows(products, "c1", new Date("2026-12-27T00:00:00Z"));
const check = (before: ApifyProduct[], after: ApifyProduct[], over: Partial<GrowthInput> = {}) =>
  evaluateGrowth({ products: after, baseline: baselineOf(before), competitor: COMPETITOR, scope: LARGE, catalog: null, ...over });
const brief = (changes: ReturnType<typeof check>) => changes.map((c) => [c.event, c.severity]);

describe("prices", () => {
  const price = (from: number, to: number) => brief(check([product("a", { priceMin: from })], [product("a", { priceMin: to })]));

  it.each([
    [100, 104.9, []],
    [100, 105, [["price_rise", "medium"]]],
    [100, 115, [["price_rise", "high"]]],
    [100, 95.1, []],
    [100, 95, [["price_cut", "medium"]]],
    [100, 85, [["price_cut", "high"]]],
    [0, 20, []],
  ])("%d to %d", (from, to, expected) => expect(price(from, to)).toEqual(expected));

  it("does not call the end of a sale a price rise, nor its start a price cut", () => {
    expect(brief(check([onSale("a", 30)], [product("a", { priceMin: 100 })]))).toEqual([]);
    expect(brief(check([product("a", { priceMin: 100 })], [onSale("a", 30)]))).toEqual([["promotion", "medium"]]);
  });

  it("does not call an invented original price a price rise", () => {
    const changes = check([product("a", { priceMin: 80 })], [product("a", { priceMin: 80, compareAtPrice: 100 })]);
    expect(changes.map((c) => c.event)).toEqual(["promotion"]);
  });

  it("finds a rise hidden behind the end of a sale, measured from the regular price", () => {
    const [change] = check([onSale("a", 20)], [product("a", { priceMin: 110 })]);
    expect(change).toMatchObject({ event: "price_rise", previous_price: 100, current_price: 110, delta_pct: 10 });
  });

  it("stays quiet about a product already on sale before regular prices were recorded", () => {
    const old = (last_discount_pct: number | null): BaselineEntry[] => [{ product_handle: "a", last_price: 70, last_discount_pct }];
    for (const discount of [30, null]) {
      const changes = check([], [onSale("a", 29)], { baseline: old(discount) });
      expect(changes).toEqual([]);
    }
  });

  describe("a cut that lasts", () => {
    const cut = {
      alert_id: 7, product_handle: "a", product_title: "a", product_url: null, currency: "USD",
      previous_price: 20, current_price: 16, created_at: "2026-12-10T00:00:00Z",
    };
    const at = (priceMin: number) => check([product("a", { priceMin: 16 })], [product("a", { priceMin })], { heldCuts: [cut] });

    it("is reported once ever, tied to the original cut", () => {
      const [change] = at(16);
      expect(change).toMatchObject({ event: "price_cut_held", delta_pct: -20, facts: { held_since: "2026-12-10T00:00:00.000Z" } });
      expect(alertRow(change, null, "run-1").dedupe_key).toBe("held:7");
    });

    it("is not reported when the price went back up", () => {
      expect(at(20).map((c) => c.event)).toEqual(["price_rise"]);
    });
  });
});

describe("promotions", () => {
  const full = (count: number) => Array.from({ length: count }, (_, i) => product(`p${i}`, { priceMin: 100 }));
  const sale = (pcts: number[], over: Partial<ApifyProduct> = {}) => pcts.map((pct, i) => (pct ? onSale(`p${i}`, pct, over) : product(`p${i}`, { priceMin: 100 })));
  const run = (pcts: number[], over: Partial<GrowthInput> = {}) => check(full(pcts.length), sale(pcts), over);

  it("reports three or more together as one promotion, rated by the typical discount", () => {
    const changes = run([12, 12, 12, 50]);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      event: "promotion",
      severity: "medium",
      product_title: "4 products",
      delta_pct: -12,
      facts: { product_count: 4, deepest_pct: 50, categories: ["Coffee"] },
    });
    expect(brief(run([15, 15, 15]))).toEqual([["promotion", "high"]]);
  });

  it("ignores markdowns under 10%", () => expect(run([9, 9, 9, 9])).toEqual([]));

  it("rates one or two ordinary products by depth, and picked products higher", () => {
    expect(brief(run([10]))).toEqual([["promotion", "low"]]);
    expect(brief(run([24, 25]))).toEqual([["promotion", "medium"], ["promotion", "low"]]);
    expect(brief(run([10], { scope: PICKED }))).toEqual([["promotion", "medium"]]);
    expect(brief(run([15], { scope: PICKED }))).toEqual([["promotion", "high"]]);
  });

  it("counts a short list of products as picked", () => {
    expect(brief(run([15], { scope: { ...LARGE, chosen: 10 } }))).toEqual([["promotion", "high"]]);
    expect(brief(run([15], { scope: { ...LARGE, chosen: 11 } }))).toEqual([["promotion", "low"]]);
  });

  it("raises a promotion when another competitor discounts the same category", () => {
    const rivalPromos = [
      { competitor_name: "Big Bean", categories: ["Whole Bean Coffee"] },
      { competitor_name: "Mug Co", categories: ["Mugs"] },
    ];
    expect(run([10], { rivalPromos })[0]).toMatchObject({ severity: "high", facts: { also_discounting: ["Big Bean"] } });
    expect(run([12, 12, 12], { rivalPromos })[0]).toMatchObject({ severity: "high" });
    expect(run([10], { rivalPromos: rivalPromos.slice(1) })[0].facts).not.toHaveProperty("also_discounting");
  });

  it("says when a sale was already running at the first check", () => {
    const [change] = evaluateGrowth({ products: sale([30, 30, 30]), baseline: [], competitor: COMPETITOR, scope: LARGE, catalog: null });
    expect(change.facts.already_running).toBe(true);
    expect(interpretationRequest(change).messages[0].content).toContain("when the sale began is unknown");
  });
});

describe("categories", () => {
  it.each([
    ["Coffee", "whole bean coffee", true],
    ["Mugs", "Mug", true],
    ["Coffee", "Mugs", false],
    ["", "Coffee", false],
    ["Coffee & Tea", "Tea and Coffee", true],
  ])("%s and %s", (a, b, same) => expect(sameCategory(a, b)).toBe(same));
});

describe("stock", () => {
  const stock = (from: [number, number], to: [number, number], over: Partial<GrowthInput> = {}) =>
    check([product("a", sizes(...from))], [product("a", sizes(...to))], over);

  it("ignores a single size selling out, until half are gone", () => {
    expect(stock([0, 10], [4, 10])).toEqual([]);
    expect(stock([4, 10], [5, 10])[0]).toMatchObject({ event: "partly_sold_out", severity: "high", facts: { sizes_out: 5, sizes_total: 10 } });
    expect(stock([5, 10], [6, 10])).toEqual([]);
  });

  it("reports selling out and coming back", () => {
    expect(brief(stock([6, 10], [10, 10]))).toEqual([["sold_out", "high"]]);
    expect(brief(stock([10, 10], [2, 10]))).toEqual([["back_in_stock", "low"]]);
  });

  it("calls a product a likely bestseller on its third sell-out in 30 days", () => {
    const after = (times: number) => stock([0, 2], [2, 2], { sellouts: new Map([["a", times]]) })[0].facts;
    expect(after(0)).toEqual({ times_sold_out_30d: 1 });
    expect(after(1)).toEqual({ times_sold_out_30d: 2 });
    expect(after(2)).toEqual({ times_sold_out_30d: 3, bestseller: true });
  });

  it("does not invent a half-sold-out change from a row that never recorded sizes", () => {
    const old: BaselineEntry[] = [{ product_handle: "a", last_price: 20, last_in_stock: true }];
    expect(check([], [product("a", sizes(6, 10))], { baseline: old })).toEqual([]);
    expect(brief(check([], [product("a", sizes(10, 10))], { baseline: old }))).toEqual([["sold_out", "high"]]);
  });

  it("says nothing when the store does not publish stock", () => {
    const unknown = { available: undefined, fullyOutOfStock: undefined };
    expect(check([product("a")], [product("a", unknown)])).toEqual([]);
  });
});

describe("the catalogue", () => {
  const known = [product("a"), product("b"), product("c")];
  const catalog = { tracked: new Set(["a", "b", "c"]), newestPublished: Date.parse("2026-12-01"), complete: true };
  const launched = (handle: string) => product(handle, { publishedAt: "2026-12-20T00:00:00Z" });

  it("names one launch and groups several, always as background news", () => {
    expect(check(known, [...known, launched("x")], { catalog })).toEqual([
      expect.objectContaining({ event: "launch", severity: "low", product_title: "x", current_price: 20 }),
    ]);
    expect(check(known, [...known, launched("x"), launched("y")], { catalog })).toEqual([
      expect.objectContaining({ event: "launch", product_title: "2 new products", product_handle: null }),
    ]);
  });

  it("raises only the removal of a bestseller or a picked product", () => {
    const sellouts = new Map([["a", 3]]);
    expect(check(known, [], { removed: ["a", "b", "c"], sellouts }).map((c) => [c.product_title, c.severity])).toEqual([
      ["a", "high"],
      ["2 products removed", "low"],
    ]);
    expect(brief(check(known, [], { removed: ["b"], scope: PICKED }))).toEqual([["removal", "high"]]);
  });

  it("gives launches and removals in one run different keys, so neither is dropped as a duplicate", () => {
    const changes = check(known, [launched("x"), launched("y")], { catalog, removed: ["b", "c"] });
    const keys = changes.map((change) => alertRow(change, null, "run").dedupe_key);
    expect(new Set(keys).size).toBe(2);
  });

  it("waits 48 hours before calling a product removed", () => {
    const now = new Date("2026-12-28T00:00:00Z");
    const rows: BaselineEntry[] = [
      { product_handle: "new", last_price: 1, missing_since: null },
      { product_handle: "recent", last_price: 1, missing_since: "2026-12-26T00:00:01Z" },
      { product_handle: "gone", last_price: 1, missing_since: new Date("2026-12-26T00:00:00Z") },
    ];
    expect(confirmRemovals(["new", "recent", "gone"], rows, now)).toEqual({ confirmed: ["gone"], newlyMissing: ["new"] });
  });
});

it("reports only the signals asked for", () => {
  const before = [product("a", { priceMin: 100, ...sizes(0, 2), variants: undefined })];
  const after = [product("a", { priceMin: 80, available: false, fullyOutOfStock: true })];
  expect(check(before, after).map((c) => c.signal_type).sort()).toEqual(["inventory_status", "sku_price_change"]);
  expect(check(before, after, { allowedSignals: ["inventory_status"] }).map((c) => c.signal_type)).toEqual(["inventory_status"]);
});
