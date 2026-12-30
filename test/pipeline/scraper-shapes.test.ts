import { describe, expect, it } from "vitest";

import { normalizeProducts } from "@/lib/pipeline/scraper-shapes";
import type { ApifyProduct } from "@/lib/pipeline/signal-evaluation";

/** From autofacts/shopify's published sample. Not yet checked against a run of ours. */
const counted = (over: object = {}) =>
  ({
    title: "Dark Roast", handle: "dark-roast", priceMin: 105, inventoryCount: 40, inventoryAccuracy: "exact",
    variants: [
      { id: "1", title: "12 oz", sku: "D12", price: { current: 10500, previous: 0, stockStatus: "InStock" } },
      { id: "2", title: "5 lb", sku: "D5", price: { current: 21000, previous: 25000, stockStatus: "OutOfStock" } },
    ],
    ...over,
  }) as unknown as ApifyProduct;
const one = (product: ApifyProduct) => normalizeProducts([product])[0];

describe("the scraper that also counts stock", () => {
  it("is read in the usual shape, with prices in whole units", () => {
    expect(one(counted())).toMatchObject({
      unitsLeft: 40,
      variants: [
        { variantId: "1", title: "12 oz", sku: "D12", price: 105, compareAtPrice: null, available: true },
        { variantId: "2", price: 210, compareAtPrice: 250, available: false },
      ],
    });
  });

  it("works out the units from the product itself, since yen has no cents", () => {
    expect(one(counted({ priceMin: 10500 })).variants?.[0].price).toBe(10500);
  });

  it("gives no price rather than one that is out by a hundred", () => {
    expect(one(counted({ priceMin: 77 })).variants?.[0].price).toBeNull();
  });

  it.each([["some sizes hide theirs", { inventoryAccuracy: "partial" }], ["the count makes no sense", { inventoryCount: -3 }], ["there is none", { inventoryCount: null }]])(
    "gives no stock count when %s",
    (_why, over) => expect(one(counted(over)).unitsLeft).toBeNull(),
  );

  it("leaves the other scraper's products exactly as they are", () => {
    const product = { title: "Mug", handle: "mug", variants: [{ variantId: 1, price: 12, available: true }] } as unknown as ApifyProduct;
    expect(one(product)).toBe(product);
  });
});
