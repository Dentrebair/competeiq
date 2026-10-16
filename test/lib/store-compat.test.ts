import { describe, expect, it } from "vitest";

import { capabilitiesFor } from "@/lib/competitor-capabilities";
import { checkShopifyCompat, evaluateProbes } from "@/lib/store-compat";
import type { FetchResult } from "@/lib/store-reader";

const res = (over: Partial<FetchResult>): FetchResult => ({
  ok: true,
  status: 200,
  contentType: "text/html",
  body: "",
  finalUrl: "https://shop.example/",
  ...over,
});

const feed = (products: unknown[], over: Partial<FetchResult> = {}) =>
  res({ contentType: "application/json", body: JSON.stringify({ products }), ...over });

const product = (variant: Record<string, unknown>) => ({ variants: [variant] });

describe("evaluateProbes", () => {
  it("passes a readable store and samples what its feed exposes", () => {
    const result = evaluateProbes(
      res({}),
      feed([
        product({ price: "30.00", compare_at_price: "50.00", available: true }),
        product({ price: "20.00", compare_at_price: null, available: false }),
      ]),
    );
    expect(result.status).toBe("ok");
    expect(result.evidence).toEqual({ sampled: 2, pricedCount: 2, onSaleCount: 1, availabilityExposed: true });
  });

  it("blocks a password-protected store, however it is signalled", () => {
    expect(evaluateProbes(res({ finalUrl: "https://shop.example/password" }), res({})).status).toBe("blocked");
    expect(evaluateProbes(res({ body: '<form action="/password">' }), res({})).status).toBe("blocked");
  });

  it("blocks a store with no readable product feed", () => {
    expect(evaluateProbes(res({}), res({ ok: false, status: 404 })).status).toBe("blocked");
    expect(evaluateProbes(res({}), feed([])).reasons[0]).toMatch(/empty/);
  });

  it("only warns on a bot challenge, because Apify uses a different network", () => {
    const result = evaluateProbes(res({}), res({ ok: false, status: 403 }));
    expect(result.status).toBe("warning");
    expect(result.reasons[0]).toMatch(/still be attempted/);
  });

  it("warns, not blocks, when the store did not answer at all", () => {
    const none = res({ ok: false, status: 0 });
    expect(evaluateProbes(none, none).status).toBe("warning");
  });

  it("trusts a readable feed even if the homepage is bot-protected", () => {
    expect(evaluateProbes(res({ ok: false, status: 403 }), feed([product({ price: "9" })])).status).toBe("ok");
  });
});

describe("checkShopifyCompat", () => {
  it("probes the homepage and a bounded sample of the feed", async () => {
    const urls: string[] = [];
    const result = await checkShopifyCompat("https://shop.example/", async (url) => {
      urls.push(url);
      return url.includes("products.json") ? feed([product({ price: "5" })]) : res({});
    });
    expect(urls.sort()).toEqual(["https://shop.example", "https://shop.example/products.json?limit=50"]);
    expect(result.status).toBe("ok");
    expect(Date.parse(result.checkedAt)).not.toBeNaN();
  });
});

describe("capabilitiesFor", () => {
  const evidence = { sampled: 50, pricedCount: 50, onSaleCount: 0, availabilityExposed: false };

  it("offers the four live signals and notes what this store actually exposes", () => {
    const caps = capabilitiesFor(evidence);
    expect(caps.filter((c) => !c.comingSoon).map((c) => c.signal)).toEqual([
      "sku_price_change",
      "catalog_change",
      "promo_discount",
      "inventory_status",
    ]);
    expect(caps.find((c) => c.signal === "inventory_status")?.available).toBe(false);
    expect(caps.find((c) => c.signal === "promo_discount")).toMatchObject({
      available: true,
      note: expect.stringMatching(/when a sale appears/),
    });
  });

  it("does not claim a signal is missing just because nothing is on sale", () => {
    expect(capabilitiesFor(evidence).find((c) => c.signal === "promo_discount")?.available).toBe(true);
  });

  it("says plainly when nothing has been checked", () => {
    const live = capabilitiesFor(null).filter((c) => !c.comingSoon);
    expect(live.every((c) => c.available && /Not checked/.test(c.note))).toBe(true);
  });

  it("lists signals no integration collects yet, but never as selectable", () => {
    const soon = capabilitiesFor(evidence).filter((c) => c.comingSoon);
    expect(soon.map((c) => c.signal).sort()).toEqual(["ad_creative", "newsletter", "review_sentiment", "website_change"]);
    expect(soon.every((c) => !c.available && c.note === "Coming soon")).toBe(true);
  });
});
