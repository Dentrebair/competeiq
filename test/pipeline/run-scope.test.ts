import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import type { MonitoringScope } from "@/lib/monitoring-scope";
import { confirmRemovals, evaluateGrowth } from "@/lib/pipeline/growth-rules";
import { productDiscount } from "@/lib/pipeline/product-discount";
import { observationRows } from "@/lib/pipeline/product-observations";
import { applyScope, planRead, type ReadInput, type RunScope } from "@/lib/pipeline/run-scope";
import {
  baselineRows,
  firstRunSummary,
  interpretationRequest,
  type ApifyProduct,
  type BaselineEntry,
} from "@/lib/pipeline/signal-evaluation";
import type { SignalType } from "@/lib/signals";

/**
 * Several runs in a row against one store, which is where the false alerts came
 * from: each run looked right alone. The Baseline is kept in memory with the same
 * rules persistProcessedRun applies in SQL (worker-db.integration.test.ts covers those).
 */

const URL_ = "https://acme.example";
const COMPETITOR = { id: "c1", name: "Acme" };

/** Newest first, like the Actor: a lower `age` was published later. */
const product = (handle: string, age: number, over: Partial<ApifyProduct> = {}): ApifyProduct => ({
  url: `${URL_}/products/${handle}`,
  title: handle,
  priceMin: 20,
  priceMax: 20,
  compareAtPrice: null,
  currency: "USD",
  available: true,
  fullyOutOfStock: false,
  publishedAt: new Date(Date.UTC(2026, 11, 28) - age * 86_400_000).toISOString(),
  ...over,
});
const catalogue = (count: number, prefix = "p") => Array.from({ length: count }, (_, i) => product(`${prefix}${i}`, i + 10));

function monitor(initial: MonitoringScope) {
  let scope = initial;
  let version = 1;
  const baseline = new Map<string, BaselineEntry>();
  /** One check a day unless a test says otherwise. */
  let clock = Date.UTC(2026, 11, 28);

  /** The Actor's own behaviour: the store's newest, or those whose name contains one asked for. */
  const read = (store: ApifyProduct[], { storeKeywords, maxProducts }: ReadInput, refused: string[] = []) =>
    store
      .filter((p) => !storeKeywords || storeKeywords.some((name) => p.url!.includes(name)))
      .filter((p) => !refused.some((h) => p.url!.endsWith(`/${h}`)))
      .slice(0, maxProducts);

  return {
    choose(next: MonitoringScope) {
      scope = next;
      version += 1;
    },
    tracked: () => [...baseline.values()].filter((row) => row.scope_version === version).map((row) => row.product_handle),
    run(store: ApifyProduct[], opts: { signals?: SignalType[]; refused?: string[]; dataset?: ApifyProduct[]; hoursLater?: number } = {}) {
      clock += (opts.hoursLater ?? 24) * 3_600_000;
      const now = new Date(clock);
      const tracked = [...baseline.values()]
        .filter((row) => row.scope_version === version)
        .map((row) => ({ product_handle: row.product_handle as string }));
      const plan = planRead({ url: URL_, scope, scopeVersion: version }, tracked);
      const dataset = opts.dataset ?? read(store, plan.input, opts.refused);
      const before = [...baseline.values()];
      const scoped = applyScope(plan.scope, dataset, before);
      const checksCatalog = !opts.signals || opts.signals.includes("catalog_change");
      const gone = confirmRemovals(checksCatalog ? scoped.removed : [], before, now);
      const changes = evaluateGrowth({
        products: scoped.products,
        baseline: before,
        competitor: COMPETITOR,
        scope: plan.scope,
        catalog: scoped.catalog,
        removed: gone.confirmed,
        allowedSignals: opts.signals,
      });

      for (const row of baselineRows(scoped.products, COMPETITOR.id, now, {
        previous: before,
        allowedSignals: opts.signals,
        scopeVersion: (h) => (!scoped.catalog || checksCatalog || scoped.catalog.tracked.has(h) ? scoped.version : null),
      })) {
        const old = baseline.get(row.product_handle);
        baseline.set(row.product_handle, { ...row, scope_version: row.scope_version ?? old?.scope_version ?? null });
      }
      for (const handle of gone.confirmed) baseline.get(handle)!.scope_version = null;
      for (const handle of gone.newlyMissing) baseline.get(handle)!.missing_since = now;
      return { changes, result: scoped.result, plan, cost: dataset.length };
    },
  };
}

const kinds = (changes: { signal_type: string }[]) => changes.map((change) => change.signal_type);

describe("a chosen number of products", () => {
  it("does not report a launch as a removal, and keeps watching the same products", () => {
    const store = catalogue(30);
    const watch = monitor({ mode: "count", limit: 5 });
    watch.run(store);
    const picked = watch.tracked();
    expect(picked).toEqual(["p0", "p1", "p2", "p3", "p4"]);

    const later = [product("launch", 1), ...store];
    for (let i = 0; i < 3; i++) expect(watch.run(later).changes).toEqual([]);
    expect(watch.tracked()).toEqual(picked);
  });

  it("reads what was chosen, and pays for at most 25 others whose names overlap", () => {
    const watch = monitor({ mode: "count", limit: 5 });
    expect(watch.run(catalogue(30)).cost).toBe(5);
    // "p1" is also in p10 to p19, and so on. None of them may join the products watched.
    const again = watch.run(catalogue(400));
    expect(again.cost).toBe(30);
    expect(again.result).toMatchObject({ monitoring: 5, missing: 0 });
    expect(watch.tracked()).toEqual(["p0", "p1", "p2", "p3", "p4"]);
  });

  it("still reports a price move on a watched product after newer launches", () => {
    const store = catalogue(30);
    const watch = monitor({ mode: "count", limit: 5 });
    watch.run(store);
    const launches = Array.from({ length: 8 }, (_, i) => product(`new${i}`, i));
    const cut = store.map((p) => (p.title === "p4" ? { ...p, priceMin: 15 } : p));
    const { changes } = watch.run([...launches, ...cut]);
    expect(changes).toEqual([expect.objectContaining({ signal_type: "sku_price_change", product_handle: "p4", delta_pct: -25 })]);
  });

  it("says what was found when the store has fewer than were chosen", () => {
    const watch = monitor({ mode: "count", limit: 100 });
    const expected = { mode: "count", chosen: 100, monitoring: 64, may_have_more: false, missing: 0 };
    expect(watch.run(catalogue(64)).result).toEqual(expected);
    expect(watch.run(catalogue(64)).result).toEqual(expected);
  });

  it("treats a product the store refused to return as unread, not removed", () => {
    const store = catalogue(30);
    const watch = monitor({ mode: "count", limit: 5 });
    watch.run(store);
    const { changes, result } = watch.run(store, { refused: ["p1", "p3"] });
    expect(changes).toEqual([]);
    expect(result).toMatchObject({ monitoring: 5, missing: 2 });
    expect(watch.run(store).result).toMatchObject({ monitoring: 5, missing: 0 });
  });

  it("re-reads a larger set from the catalogue, a little past its size, and ignores the extras", () => {
    const store = catalogue(300);
    const watch = monitor({ mode: "count", limit: 100 });
    watch.run(store);
    const { plan, changes, result } = watch.run([product("launch", 1), ...store]);
    expect(plan.input).toEqual({ domains: [URL_], maxProducts: 120 });
    expect(changes).toEqual([]);
    expect(result).toMatchObject({ monitoring: 100, missing: 0 });
    expect(watch.tracked()).not.toContain("launch");
  });

  it("picks afresh, quietly, when the choice is changed or saved again", () => {
    const store = catalogue(30);
    const watch = monitor({ mode: "count", limit: 5 });
    watch.run(store);
    const later = [product("launch", 1), ...store];
    watch.choose({ mode: "count", limit: 10 });
    const { changes, result } = watch.run(later);
    expect(changes).toEqual([]);
    expect(result).toMatchObject({ chosen: 10, monitoring: 10 });
    expect(watch.tracked()).toContain("launch");
  });
});

describe("the whole store", () => {
  const store = catalogue(40);

  it("reports a launch once, and a removal once it has lasted 48 hours", () => {
    const watch = monitor({ mode: "whole_store" });
    expect(watch.run(store).changes).toEqual([]);

    const launched = [product("launch", 1), ...store];
    expect(watch.run(launched).changes).toEqual([expect.objectContaining({ event: "launch", product_handle: "launch" })]);
    expect(watch.run(launched).changes).toEqual([]);

    const removed = launched.filter((p) => p.title !== "p7");
    expect(watch.run(removed).changes).toEqual([]);
    expect(watch.run(removed).changes).toEqual([]);
    expect(watch.run(removed).changes).toEqual([expect.objectContaining({ event: "removal", product_handle: "p7" })]);
    expect(watch.run(removed).changes).toEqual([]);
    expect(watch.run(removed).result).toMatchObject({ monitoring: 40, may_have_more: false });
  });

  it("starts the 48 hours again when a product comes back, and does not call its return a launch", () => {
    const watch = monitor({ mode: "whole_store" });
    const without = store.filter((p) => p.title !== "p7");
    watch.run(store);
    for (const read of [without, store, without, without]) expect(watch.run(read).changes).toEqual([]);
    expect(watch.run(without).changes).toEqual([expect.objectContaining({ event: "removal" })]);
  });

  it("confirms a removal on the next check by hand, however much later that is", () => {
    const watch = monitor({ mode: "whole_store" });
    const without = store.filter((p) => p.title !== "p7");
    watch.run(store);
    expect(watch.run(without).changes).toEqual([]);
    expect(watch.run(without, { hoursLater: 1 }).changes).toEqual([]);
    expect(watch.run(without, { hoursLater: 24 * 20 }).changes).toEqual([expect.objectContaining({ event: "removal" })]);
  });

  it("does not call the rest of the store new after a switch from a few products", () => {
    const watch = monitor({ mode: "count", limit: 5 });
    watch.run(store);
    watch.choose({ mode: "whole_store" });
    expect(watch.run(store).changes).toEqual([]);
  });

  it("reports nothing removed when the run stopped at the limit", () => {
    const big = catalogue(600);
    const watch = monitor({ mode: "whole_store" });
    expect(watch.run(big).result).toMatchObject({ monitoring: 500, may_have_more: true });
    const { changes } = watch.run([product("launch", 1), ...big]);
    expect(changes).toEqual([expect.objectContaining({ event: "launch" })]);
  });

  it("reports nothing removed when the store stopped answering after the first page, nor new when it recovers", () => {
    const big = catalogue(400);
    const watch = monitor({ mode: "whole_store" });
    watch.run(big);
    expect(watch.run(big, { dataset: big.slice(0, 250) }).changes).toEqual([]);
    expect(watch.run(big).changes).toEqual([]);

    const cutShortFirst = monitor({ mode: "whole_store" });
    cutShortFirst.run(big, { dataset: big.slice(0, 250) });
    expect(cutShortFirst.run(big).changes).toEqual([]);
  });

  it("keeps a launch for the next full run when catalog changes were left out of this one", () => {
    const watch = monitor({ mode: "whole_store" });
    watch.run(store);
    const launched = [product("launch", 1), ...store.filter((p) => p.title !== "p7")];
    expect(watch.run(launched, { signals: ["sku_price_change"] }).changes).toEqual([]);
    expect(watch.run(launched).changes).toEqual([expect.objectContaining({ event: "launch" })]);
    watch.run(launched);
    expect(watch.run(launched).changes).toEqual([expect.objectContaining({ event: "removal" })]);
  });
});

describe("specific products", () => {
  it("reads and reports only the linked ones, from the first run", () => {
    const store = catalogue(30);
    const watch = monitor({ mode: "specific", handles: ["p9", "gone"] });
    const first = watch.run(store);
    expect(first.cost).toBe(1);
    expect(first.result).toEqual({ mode: "specific", chosen: 2, monitoring: 2, may_have_more: false, missing: 1 });

    const cut = store.map((p) => ({ ...p, priceMin: 10 }));
    expect(watch.run(cut).changes.map((c) => c.product_handle)).toEqual(["p9"]);
  });
});

describe("promotions", () => {
  const sale = (pct: number) => product("tee", 10, { compareAtPrice: 100, priceMin: 100 - pct, priceMax: 100 - pct });
  const promos = (watch: ReturnType<typeof monitor>, pct: number, signals?: SignalType[]) =>
    kinds(watch.run([sale(pct)], { signals }).changes).filter((kind) => kind === "promo_discount").length;

  it("reports an ongoing sale once, then again only if it gets deeper or restarts", () => {
    const watch = monitor({ mode: "count", limit: 1 });
    expect([30, 30, 32, 40, 40, 0, 30].map((pct) => promos(watch, pct))).toEqual([1, 0, 0, 1, 0, 0, 1]);
  });

  it("does not lose a sale that starts during a run that was not checking promotions", () => {
    const watch = monitor({ mode: "count", limit: 1 });
    expect(promos(watch, 0)).toBe(0);
    expect(promos(watch, 40, ["inventory_status"])).toBe(0);
    expect(promos(watch, 40)).toBe(1);
  });

  it("stays quiet for a product whose earlier discount was never recorded", () => {
    const known: BaselineEntry[] = [{ product_handle: "tee", last_price: 70 }];
    expect(evaluateGrowth({ products: [sale(30)], baseline: known, competitor: COMPETITOR, scope: null, catalog: null })).toEqual([]);
  });

  it("measures each size against its own price", () => {
    const bags = {
      priceMin: 20,
      compareAtPrice: 70,
      variants: [
        { title: "Small", price: 20, compareAtPrice: null },
        { title: "Large", price: 60, compareAtPrice: 70 },
      ],
    };
    expect(productDiscount(bags)).toMatchObject({ compareAt: 70, price: 60 });
    expect(Math.round(productDiscount(bags)!.pct)).toBe(14);
    expect(productDiscount({ ...bags, variants: [{ price: 20, compareAtPrice: 0 }] })).toBeNull();
  });
});

describe("runs recorded before the owner could choose", () => {
  it("compares prices but claims nothing about the catalogue", () => {
    const before: BaselineEntry[] = [{ product_handle: "p0", last_price: 40 }, { product_handle: "old", last_price: 5 }];
    const scoped = applyScope(null, catalogue(3), before);
    expect(kinds(evaluateGrowth({ products: scoped.products, baseline: before, competitor: COMPETITOR, scope: null, catalog: scoped.catalog }))).toEqual(["sku_price_change"]);
    expect(scoped).toMatchObject({ version: null, result: null, removed: [] });
  });
});

describe("the first run's summary", () => {
  const detail = (full: boolean) =>
    interpretationRequest(firstRunSummary(catalogue(10), COMPETITOR, full)[0]).messages[0].content;

  it("does not let the number chosen pass for the size of the store", () => {
    expect(detail(false)).toContain("never give this as the size of its catalogue");
    expect(detail(true)).not.toContain("operator chose");
  });
});

describe("against a real run with sizes", () => {
  const real = JSON.parse(
    readFileSync(new URL("../fixtures/apify/deathwish-2026-12-28-variants.json", import.meta.url), "utf8"),
  ) as ApifyProduct[];
  const run: RunScope = { mode: "count", version: 1, chosen: 10, handles: [], read_by: "catalogue", read_limit: 10 };

  it("finds no sale where the store publishes a compare-at price of 0", () => {
    expect(real.filter((p) => productDiscount(p) !== null)).toEqual([]);
  });

  it("reads the same products twice without a single alert", () => {
    const first = applyScope(run, real, []);
    expect(first.result).toMatchObject({ monitoring: 10, may_have_more: true, missing: 0 });
    const baseline = baselineRows(first.products, "c1", new Date(), { scopeVersion: () => 1 });
    const second = applyScope(run, real, baseline);
    expect(
      evaluateGrowth({ products: second.products, baseline, competitor: COMPETITOR, scope: run, catalog: second.catalog }),
    ).toEqual([]);
  });

  it("keeps every size's price and stock", () => {
    const rows = observationRows(real, "c1", "run-1");
    expect(rows).toHaveLength(10);
    const sleeve = rows.find((row) => row.product_handle === "dark-spirits-long-sleeve");
    expect(sleeve).toMatchObject({ in_stock: true, price_min: 35, published_at: expect.any(String) });
    expect(sleeve?.variants).toHaveLength(6);
    expect(sleeve?.variants[0]).toMatchObject({ title: "S", price: 35, available: false, id: expect.stringMatching(/^\d+$/) });
  });
});

describe("stock for a few chosen products", () => {
  // Real scans of one store: its newest five, then a few minutes later five asked for by
  // name. Read by their own links in between, everything in stock came back sold out.
  const scans = JSON.parse(readFileSync(path.join(import.meta.dirname, "../fixtures/apify/deathwish-2026-12-28-stock.json"), "utf8")) as Record<"catalogue" | "names", ApifyProduct[]>;

  it("reads the same both times, so nothing is reported", () => {
    const watch = monitor({ mode: "count", limit: 5 });
    watch.run(scans.catalogue, { dataset: scans.catalogue });
    const { plan, changes, result } = watch.run([], { dataset: scans.names });
    expect(plan.input.domains).toEqual([URL_]);
    expect(plan.input.storeKeywords).toContain("stealth-mode-snapback");
    expect(changes).toEqual([]);
    // One of the five was not asked for in the second scan, and one extra was.
    expect(result).toMatchObject({ monitoring: 5, missing: 1 });
    expect(watch.tracked()).not.toContain("light-roast-coffee");
  });

  it("reports a real sell-out", () => {
    const watch = monitor({ mode: "count", limit: 5 });
    watch.run(scans.catalogue, { dataset: scans.catalogue });
    const soldOut = scans.names.map((p) =>
      p.url!.endsWith("/stealth-mode-snapback")
        ? { ...p, available: false, fullyOutOfStock: true, variants: p.variants!.map((v) => ({ ...v, available: false })) }
        : p,
    );
    expect(watch.run([], { dataset: soldOut }).changes).toEqual([
      expect.objectContaining({ signal_type: "inventory_status", product_handle: "stealth-mode-snapback" }),
    ]);
  });
});
