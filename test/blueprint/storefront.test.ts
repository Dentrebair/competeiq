import { beforeEach, describe, expect, it, vi } from "vitest";

import pages from "../fixtures/storefront/pages.json";

const store = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/store-reader", async (original) => ({ ...(await original<typeof import("@/lib/store-reader")>()), get: store.get }));

const { bestSellerHandles, readCues, readStorefront } = await import("@/lib/blueprint/storefront");

/** What real stores showed on 2026-12-28, put back into the least page that carries it. */
type Saved = { home: string[]; scripts: string[]; best_selling: string[]; by_name: string[] };
const saved = (host: string) => (pages as unknown as Record<string, Saved>)[host];
const home = ({ home: text, scripts }: Saved) =>
  `<html><head>${scripts.map((s) => `<script src="https://${s}/a.js"></script>`).join("")}</head><body>${text.map((t) => `<p>${t.replace(/&/g, "&amp;")}</p>`).join("")}</body></html>`;
// Real cards link each product more than once.
const listing = (handles: string[]) =>
  `<nav><a href="/products/in-the-menu">Menu</a></nav><main>${handles.map((h) => `<a href="/collections/all/products/${h}?v=1">x</a><a href='/products/${h}'>y</a>`).join("")}</main>`;

describe("what a home page says", () => {
  it("reads three real stores", () => {
    expect(readCues(home(saved("www.deathwishcoffee.com")), "USD")).toEqual({
      free_shipping: false, free_shipping_over: null, bundles: true, subscriptions: true,
      tools: ["Klaviyo (email)", "Ordergroove (subscriptions)", "Rebuy (suggestions)"],
    });
    expect(readCues(home(saved("www.onyxcoffeelab.com")), "USD")).toMatchObject({ free_shipping: true, free_shipping_over: 50, bundles: false, subscriptions: true });
    expect(readCues(home(saved("www.tentree.com")), "CAD")).toMatchObject({ free_shipping: true, free_shipping_over: 100, bundles: false });
  });

  it.each([
    ["Spend £40 and get free delivery", "GBP", 40],
    ["Free standard shipping on US orders over $1,250.00", "USD", 1250],
    ["Free shipping. Mugs from $12", "USD", null],
    ["Free shipping over $75", "GBP", null],
    ["Free shipping over €75", null, 75],
  ])("free shipping: %s (%s)", (text, currency, over) => {
    expect(readCues(`<p>${text}</p>`, currency)).toMatchObject({ free_shipping: true, free_shipping_over: over });
  });

  it("does not take a store's styling for its tools", () => {
    expect(readCues('<style>.bold{font-weight:bold}</style><div class="loop smile">Hi</div>', "USD").tools).toEqual([]);
  });
});

describe("best-selling order", () => {
  const order = (host: string) => bestSellerHandles(listing(saved(host).best_selling), listing(saved(host).by_name));

  it("reads it from the two stores that show one, and not the one that draws its list in the browser", () => {
    expect(order("www.deathwishcoffee.com")).toEqual([
      "death-wish-coffee", "death-cups", "valhalla-java-odin-force-blend", "valhalla-java-single-serve-pods", "death-wish-and-valhalla-java-bundle",
    ]);
    expect(order("www.onyxcoffeelab.com")?.[0]).toBe("monarch");
    expect(order("www.tentree.com")).toBeNull();
  });

  it("does not believe a page that ignored the sort, and skips products featured above the list", () => {
    const same = listing(["a", "b", "c", "d", "e", "f"]);
    expect(bestSellerHandles(same, same)).toBeNull();
    expect(bestSellerHandles(listing(["ad", "p", "q", "r", "s", "t"]), listing(["ad", "a", "b", "c", "d", "e"]))).toEqual(["p", "q", "r", "s", "t"]);
  });
});

describe("reading a store", () => {
  const ORIGIN = "https://onyx.example";
  const onyx = saved("www.onyxcoffeelab.com");
  const page = (body: string, over: object = {}) => ({ ok: true, status: 200, contentType: "text/html", body, finalUrl: `${ORIGIN}/`, ...over });
  const refusal = { ok: false, status: 429, contentType: "", body: "", finalUrl: ORIGIN };
  const pause = vi.fn(async () => {});
  const read = () => readStorefront(ORIGIN, "USD", new Map([["monarch", "Monarch Espresso"]]), pause);

  beforeEach(() => {
    vi.clearAllMocks();
    store.get.mockReset();
  });

  it("names its best sellers, by title where one is known", async () => {
    store.get.mockResolvedValueOnce(page(home(onyx))).mockResolvedValueOnce(page(listing(onyx.best_selling))).mockResolvedValueOnce(page(listing(onyx.by_name)));
    expect((await read())?.best_sellers?.slice(0, 2)).toEqual(["Monarch Espresso", "Southern weather"]);
  });

  it("asks for one page at a time, and waits before trying again when told to slow down", async () => {
    let open = 0;
    let most = 0;
    const answers = [page(home(onyx)), page(listing(onyx.best_selling)), refusal, page(listing(onyx.by_name))];
    store.get.mockImplementation(async () => {
      most = Math.max(most, ++open);
      await Promise.resolve();
      open--;
      return answers.shift();
    });
    expect((await read())?.best_sellers).toHaveLength(5);
    expect(most).toBe(1);
    expect(pause.mock.calls).toEqual([[1000], [1000], [4000]]);
  });

  it("keeps the home page when the list stays out of reach, after one more try", async () => {
    store.get.mockResolvedValueOnce(page(home(onyx))).mockResolvedValue(refusal);
    expect(await read()).toMatchObject({ free_shipping_over: 50, best_sellers: null });
    expect(store.get).toHaveBeenCalledTimes(3);
  });

  it("reads nothing from a store that sends it elsewhere or does not answer", async () => {
    store.get.mockResolvedValueOnce(page(home(onyx), { finalUrl: "https://parked.example/" }));
    expect(await read()).toBeNull();
    store.get.mockResolvedValueOnce({ ...refusal, status: 503 });
    expect(await read()).toBeNull();
  });
});
