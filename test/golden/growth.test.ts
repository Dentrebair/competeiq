import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Ad } from "@/lib/ads/library";
import type { AdLook } from "@/lib/ads/match";
import { adBadge, alertSurface, factLines } from "@/lib/alert-events";
import { whatChanged } from "@/lib/alert-facts";
import { confirmRemovals, deadAdRemoval, evaluateGrowth, type GrowthInput } from "@/lib/pipeline/growth-rules";
import type { RunScope } from "@/lib/pipeline/run-scope";
import { alertRow, baselineRows, type ApifyProduct } from "@/lib/pipeline/signal-evaluation";

/**
 * The PRD's example cases for a growing brand: a store before and after, what its pages do and
 * what Meta shows, against the one alert an owner should get. Only the store, the pages and
 * the ads are made up. Everything between them is the real code.
 */

const world = vi.hoisted(() => ({ pages: new Map<string, number>(), look: { ok: false, reason: "failed" } as unknown, looks: 0 }));
vi.mock("@/lib/polite-get", () => ({
  PAUSE_MS: 0,
  wait: async () => {},
  politeGet: async (url: string) => {
    const status = world.pages.get(url) ?? 200;
    return { ok: status === 200, status, contentType: "text/html", body: "", finalUrl: url };
  },
}));
vi.mock("@/worker/meta-ads", () => ({
  lookAtAds: async () => {
    world.looks += 1;
    return world.look;
  },
}));
vi.spyOn(console, "log").mockImplementation(() => {});

const { checkAds, confirmStock, stillOpen } = await import("@/worker/evidence");

const RIVAL = { id: "c1", name: "Rival", brandId: "b1", domain: "rival.example", url: "https://rival.example", facebookPage: null };
const PICKED: RunScope = { mode: "count", version: 1, chosen: 5, handles: [], read_by: "names", read_limit: 30 };
const STORE: RunScope = { mode: "whole_store", version: 1, chosen: null, handles: [], read_by: "catalogue", read_limit: 500 };
const link = (handle: string) => `https://rival.example/products/${handle}`;

const item = (handle: string, over: Partial<ApifyProduct> = {}): ApifyProduct => ({
  url: link(handle), title: handle, priceMin: 20, compareAtPrice: null, currency: "USD", available: true, fullyOutOfStock: false, productType: "Coffee", ...over,
});
const out = (handle: string) => item(handle, { available: false, fullyOutOfStock: true });
const sale = (handle: string, pct: number, over: Partial<ApifyProduct> = {}) => item(handle, { priceMin: 100 - pct, compareAtPrice: 100, ...over });
const full = (handle: string) => item(handle, { priceMin: 100 });
const sizes = (handle: string, gone: number, total: number) =>
  item(handle, { fullyOutOfStock: gone === total, available: gone < total, variants: Array.from({ length: total }, (_, i) => ({ title: `S${i}`, price: 20, available: i >= gone })) });
const many = (n: number, make: (handle: string) => ApifyProduct) => Array.from({ length: n }, (_, i) => make(`p${i}`));

const ad = (over: Partial<Ad> = {}): Ad => ({
  id: "1", text: "Meet it.", hook: "Meet it.", links: [link("a")], started: "2026-12-12", catalogue: false, url: "https://www.facebook.com/ads/library/?id=1", ...over,
});
const seen = (...ads: Ad[]): AdLook => ({ ok: true, ads, complete: true });
const elsewhere = ad({ id: "9", text: "Our mugs.", links: [link("mug")] });

type Case = {
  name: string;
  before: ApifyProduct[];
  after: ApifyProduct[];
  scope?: RunScope;
  ads?: AdLook;
  pages?: Record<string, number>;
  more?: Partial<GrowthInput>;
  /** event, severity, ad badge. */
  expected: [string, string, string?][];
  /** How many paid ad lookups this may cause. */
  looks: 0 | 1;
};

const CASES: Case[] = [
  // Stockouts
  { name: "a hero product sells out while an ad points to it", before: [item("a")], after: [out("a")], ads: seen(ad()), expected: [["sold_out", "high", "Ads to a sold-out page"]], looks: 1 },
  { name: "a hero product sells out and no ad points to it", before: [item("a")], after: [out("a")], ads: seen(elsewhere), expected: [["sold_out", "high", "No matching ads"]], looks: 1 },
  { name: "a sell-out is still told when the ad lookup fails", before: [item("a")], after: [out("a")], expected: [["sold_out", "high", "Ads not checked"]], looks: 1 },
  { name: "a sell-out is still told when ads are switched off", before: [item("a")], after: [out("a")], ads: { ok: false, reason: "off" }, expected: [["sold_out", "high", "Ads not checked"]], looks: 1 },
  { name: "a page that answers 404 is not a sell-out", before: [item("a")], after: [out("a")], pages: { a: 404 }, expected: [], looks: 0 },
  { name: "a store that is down is not a sell-out", before: [item("a")], after: [out("a")], pages: { a: 503 }, expected: [], looks: 0 },
  { name: "a store that refuses us does not hide a sell-out", before: [item("a")], after: [out("a")], pages: { a: 403 }, ads: seen(ad()), expected: [["sold_out", "high", "Ads to a sold-out page"]], looks: 1 },
  { name: "half the sizes go", before: [sizes("a", 0, 4)], after: [sizes("a", 2, 4)], expected: [["partly_sold_out", "high"]], looks: 0 },
  { name: "one size of six goes", before: [sizes("a", 0, 6)], after: [sizes("a", 1, 6)], expected: [], looks: 0 },
  { name: "it was sold out already", before: [out("a")], after: [out("a")], expected: [], looks: 0 },
  { name: "it comes back", before: [out("a")], after: [item("a")], expected: [["back_in_stock", "low"]], looks: 0 },
  { name: "a third sell-out in a month", before: [item("a")], after: [out("a")], ads: seen(ad()), more: { sellouts: new Map([["a", 2]]) }, expected: [["sold_out", "high", "Ads to a sold-out page"]], looks: 1 },
  // Sales
  { name: "a sale with ads behind it", before: [full("a")], after: [sale("a", 20)], ads: seen(ad()), expected: [["promotion", "high", "Active ads"]], looks: 1 },
  { name: "a quiet markdown", before: [full("a")], after: [sale("a", 20)], ads: seen(elsewhere), expected: [["promotion", "medium", "No matching ads"]], looks: 1 },
  { name: "a sale when nobody knows about ads", before: [full("a")], after: [sale("a", 20)], expected: [["promotion", "high", "Ads not checked"]], looks: 1 },
  { name: "a sale backed by an ad for the whole offer", before: [full("a")], after: [sale("a", 20)], ads: seen(ad({ text: "20% off everything", links: ["https://rival.example/"] })), expected: [["promotion", "high", "Active ads"]], looks: 1 },
  { name: "nine per cent off is not a sale", before: [full("a")], after: [sale("a", 9)], expected: [], looks: 0 },
  { name: "the same sale the next day", before: [sale("a", 20)], after: [sale("a", 20)], expected: [], looks: 0 },
  { name: "a sale that gets five points deeper", before: [sale("a", 20)], after: [sale("a", 25)], ads: seen(ad()), expected: [["promotion", "high", "Active ads"]], looks: 1 },
  { name: "a storewide sale is one alert", before: many(8, full), after: many(8, (h) => sale(h, 20)), ads: seen(ad({ links: [link("p3")] })), expected: [["promotion", "high", "Active ads"]], looks: 1 },
  { name: "two rivals discount the same category within 48 hours", before: [full("a")], after: [sale("a", 12)], ads: seen(elsewhere), more: { rivalPromos: [{ competitor_name: "Other", categories: ["Coffee"] }] }, expected: [["promotion", "high", "No matching ads"]], looks: 1 },
  { name: "a small discount on an ordinary product in a big store costs no lookup", before: [full("a")], after: [sale("a", 12)], scope: STORE, expected: [["promotion", "low"]], looks: 0 },
  { name: "a sale ending is not a price rise", before: [sale("a", 20)], after: [full("a")], expected: [], looks: 0 },
  // Prices
  { name: "a price rise of 5%", before: [item("a", { priceMin: 20 })], after: [item("a", { priceMin: 21 })], expected: [["price_rise", "medium"]], looks: 0 },
  { name: "a price rise of 4%", before: [item("a", { priceMin: 25 })], after: [item("a", { priceMin: 26 })], expected: [], looks: 0 },
  { name: "a plain price cut is shown straight away", before: [item("a", { priceMin: 20 })], after: [item("a", { priceMin: 16 })], expected: [["price_cut", "high"]], looks: 0 },
  {
    name: "a price cut that has held for 14 days", before: [item("a", { priceMin: 16 })], after: [item("a", { priceMin: 16 })],
    more: { heldCuts: [{ alert_id: 1, product_handle: "a", product_title: "a", product_url: null, currency: "USD", previous_price: 20, current_price: 16, created_at: "2026-12-10T00:00:00Z" }] },
    expected: [["price_cut_held", "medium"]], looks: 0,
  },
  { name: "a price that has gone back up", before: [item("a", { priceMin: 16 })], after: [item("a", { priceMin: 16.5 })], expected: [], looks: 0 },
  // Nothing
  { name: "nothing changed", before: many(5, item), after: many(5, item), expected: [], looks: 0 },
  { name: "only a product's name changed", before: [item("a")], after: [item("a", { title: "A new name" })], expected: [], looks: 0 },
];

beforeEach(() => {
  world.pages.clear();
  world.look = { ok: false, reason: "failed" };
  world.looks = 0;
});

const baselineOf = (products: ApifyProduct[]) => baselineRows(products, "c1", new Date("2026-12-29T00:00:00Z"), { scopeVersion: () => 1 });

describe("a competitor's move, and the one alert it should make", () => {
  it.each(CASES.map((c) => [c.name, c] as const))("%s", async (_name, { before, after, scope = PICKED, ads, pages = {}, more, expected, looks }) => {
    if (ads) world.look = ads;
    for (const [handle, status] of Object.entries(pages)) world.pages.set(link(handle), status);
    const found = evaluateGrowth({ products: after, baseline: baselineOf(before), competitor: RIVAL, scope, catalog: null, ...more });
    const { changes } = await checkAds(RIVAL, (await confirmStock(found)).changes, []);
    expect(changes.map((c) => [c.event, c.severity, adBadge(c.facts)?.label].filter(Boolean))).toEqual(expected);
    expect(world.looks).toBe(looks);

    for (const change of changes) {
      // Every alert says what happened by itself, and says so when ads are unknown.
      const row = alertRow(change, "run-1");
      expect(row.summary).toBe(whatChanged(change));
      expect(row.summary).toMatch(/^[A-Za-z0-9].*\.$/);
      expect(row.summary).not.toMatch(/undefined|null|NaN/);
      expect([row.impact, row.recommended_action]).toEqual([null, ""]);
      expect(alertSurface(row)).toBe(change.event === "price_cut_held" || change.severity === "low" ? "weekly" : "attention");
      if (!change.facts.ads) expect(factLines(change).join(" ")).not.toMatch(/their ads/i);
    }
  });
});

describe("a product that disappears", () => {
  const baseline = baselineOf([item("a"), item("b")]);
  const missing = { handle: "a", title: "a", url: link("a") };
  const now = new Date("2026-12-30T00:00:00Z");
  const soldOutElsewhere = evaluateGrowth({ products: [out("b")], baseline, competitor: RIVAL, scope: PICKED, catalog: null });

  it("waits 48 hours before it is called removed", () => {
    expect(confirmRemovals(["a"], baseline, now)).toEqual({ confirmed: [], newlyMissing: ["a"] });
    const twoDaysOn = baseline.map((row) => ({ ...row, missing_since: "2026-12-27T00:00:00Z" }));
    expect(confirmRemovals(["a"], twoDaysOn, now).confirmed).toEqual(["a"]);
  });

  it("is not removed while its page still opens", async () => {
    expect([...(await stillOpen(["a", "b"], baseline))]).toEqual(["a", "b"]);
    world.pages.set(link("a"), 404);
    expect([...(await stillOpen(["a", "b"], baseline))]).toEqual(["b"]);
  });

  it("is told at once when an ad still points to its missing page", async () => {
    world.pages.set(link("a"), 404);
    world.look = seen(ad());
    const { deadAds } = await checkAds(RIVAL, soldOutElsewhere, [missing]);
    expect(deadAds).toHaveLength(1);
    const change = deadAdRemoval(RIVAL, missing, { ads: deadAds[0].ads }, now);
    expect(change).toMatchObject({ event: "removal", severity: "high", dedupe_key: "dead-ad:c1:a:2026-12" });
    expect(alertRow(change, "run-1").summary).toBe("a is gone from their store.");
  });

  it("is not told at once when its page opens, or no ad points to it", async () => {
    world.look = seen(ad());
    expect((await checkAds(RIVAL, soldOutElsewhere, [missing])).deadAds).toEqual([]);
    world.pages.set(link("a"), 404);
    world.look = seen(elsewhere);
    expect((await checkAds(RIVAL, soldOutElsewhere, [missing])).deadAds).toEqual([]);
  });
});

it("a stockout that could not be believed is looked for again next time", async () => {
  world.pages.set(link("a"), 503);
  const before = baselineOf([item("a")]);
  const { held } = await confirmStock(evaluateGrowth({ products: [out("a")], baseline: before, competitor: RIVAL, scope: PICKED, catalog: null }));
  const after = baselineRows([out("a")], "c1", new Date(), { previous: before, holdStock: held });
  expect(after[0]).toMatchObject({ last_in_stock: true, last_sold_out_pct: 0 });
  world.pages.clear();
  const next = evaluateGrowth({ products: [out("a")], baseline: after, competitor: RIVAL, scope: PICKED, catalog: null });
  expect(next.map((c) => c.event)).toEqual(["sold_out"]);
});
