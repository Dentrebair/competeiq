import { describe, expect, it } from "vitest";

import { describeRunSummary, summarizeRun } from "@/lib/pipeline/run-summary";

const fmt = (n: number, c: string | null) => `${c === "USD" ? "$" : ""}${n.toFixed(2)}`;

describe("summarizeRun", () => {
  it("counts products, price range, markdowns and stock", () => {
    const summary = summarizeRun([
      { title: "A", priceMin: 10, compareAtPrice: 15, currency: "USD", available: true },
      { title: "B", priceMin: 40, compareAtPrice: 0, currency: "USD", available: false },
      { title: "C", priceMin: 25, compareAtPrice: null, currency: "USD", fullyOutOfStock: false },
    ]);
    expect(summary).toEqual({
      products: 3,
      priced: 3,
      price_min: 10,
      price_max: 40,
      currency: "USD",
      on_sale: 1,
      stock_known: 3,
      in_stock: 2,
    });
  });

  it("copes with an empty run and with products that carry no price or stock status", () => {
    expect(summarizeRun([])).toMatchObject({ products: 0, priced: 0, price_min: null, price_max: null, on_sale: 0, stock_known: 0 });
    expect(summarizeRun([{ title: "x" }, { title: "y", priceMin: "n/a" }])).toMatchObject({ products: 2, priced: 0, stock_known: 0 });
  });

  it("prefers fullyOutOfStock over available when both are present", () => {
    expect(summarizeRun([{ fullyOutOfStock: true, available: true }]).in_stock).toBe(0);
  });

  it("does not count a compare-at price that is not above the price as a sale", () => {
    expect(summarizeRun([{ priceMin: 10, compareAtPrice: 10 }, { priceMin: 10, compareAtPrice: 8 }]).on_sale).toBe(0);
  });
});

describe("describeRunSummary", () => {
  it("reads as one line", () => {
    const line = describeRunSummary(
      { products: 5, priced: 5, price_min: 1.59, price_max: 299.99, currency: "USD", on_sale: 0, stock_known: 5, in_stock: 5 },
      fmt,
    );
    expect(line).toBe("5 products · $1.59–$299.99 · 0 on sale · 5 in stock");
  });

  it("uses singular, one price, and leaves out stock when unknown", () => {
    const line = describeRunSummary(
      { products: 1, priced: 1, price_min: 9, price_max: 9, currency: "USD", on_sale: 1, stock_known: 0, in_stock: 0 },
      fmt,
    );
    expect(line).toBe("1 product · $9.00 · 1 on sale");
  });
});
