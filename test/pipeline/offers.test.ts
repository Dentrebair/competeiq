import { describe, expect, it } from "vitest";

import { offerIn, pageShows } from "@/lib/ads/offer";
import { buyButton } from "@/lib/pipeline/buy-button";
import { saleHistory, type EarlierCheck } from "@/lib/pipeline/sale-history";
import { shippingFrom } from "@/lib/pipeline/shipping";

/** The snippets are cut from real stores' pages, read on 2026-12-31. */
describe("buyButton", () => {
  it.each([
    ["Stumptown", '<button type="submit" name="add" disabled><span>Sold Out</span></button>', "sold_out"],
    ["a switched-off add to cart", '<button type="submit" disabled="disabled">Add to Cart</button>', "sold_out"],
    ["Glossier", "<form><button disabled>Sold out</button><button>Notify me</button></form>", "waitlist"],
    ["Bulletproof", '<button class="klaviyo">Email Me When Available</button>', "waitlist"],
    ["Hiut Denim, off until an email is typed", "<button disabled>Email me when back in stock</button>", "waitlist"],
    ["a link", '<a href="#">Join the waitlist</a>', "waitlist"],
    ["a preorder", "<button>Pre-order now</button><button disabled>Sold out</button>", "preorder"],
    ["a preorder that is over", "<button disabled>Preorder</button><button disabled>Sold out</button>", "sold_out"],
    ["mudwtr, whose waitlist is added in the browser", "<button disabled>Out of stock</button><script>klaviyo.enable('backinstock', {})</script>", null],
    ["a button drawn in the browser", "<div id='app'></div>", null],
    ["words in a script or a template", "<template><button>Notify me</button></template><script>'Sold out'</script>", null],
    ["a paragraph about preorders", "<p>Preorder policy</p><button disabled>Sold out</button>", "sold_out"],
  ])("%s", (_store, html, expected) => expect(buyButton(html)).toBe(expected));
});

describe("shippingFrom", () => {
  it.each([
    ["ColourPop, home and abroad in one line", "Free U.S. shipping $35+ Free international shipping $60+", { status: "free_over", over: 35 }],
    ["Bulletproof, with a lower one for subscribers", "Free shipping on subscriptions over $25. Free shipping over $49", { status: "free_over", over: 49 }],
    ["Manitobah", "Free shipping over $150. For orders under $150, standard shipping is a flat fee of $10.", { status: "free_over", over: 150, flat: 10 }],
    ["two flat fees", "Free shipping over $150. A flat fee of $10, or a flat rate of $25.", { status: "free_over", over: 150 }],
    ["free without saying when", "Enjoy free shipping.", { status: "mentioned" }],
    ["nothing", "Welcome", { status: "not_shown" }],
  ])("%s", (_store, text, expected) => expect(shippingFrom([`<p>${text}</p>`], "USD")).toEqual(expected));
  it("leaves out terms in another money", () => expect(shippingFrom(["<p>Free shipping over £40</p>"], "USD")).toEqual({ status: "mentioned" }));
});

describe("saleHistory", () => {
  const NOW = new Date("2026-12-31T00:00:00Z");
  const ago = (days: number) => new Date(NOW.getTime() - days * 86_400_000).toISOString();
  const check = (days: number, discounted = 0, pct: number | null = discounted ? 20 : null): EarlierCheck => ({ at: ago(days), discounted, pct });
  const look = (checks: EarlierCheck[], products = 1, pct = 20) => saleHistory({ checks, since: checks[0]?.at ?? null }, { products, pct }, NOW);

  it("counts a sale that lasted several checks once", () => {
    expect(look([check(20), check(15, 1), check(14, 1), check(10)])).toMatchObject({ kind: "some", earlier: 1 });
  });
  it("does not count the sale that is still running and only got deeper", () => {
    expect(look([check(20), check(2, 1, 10)], 1, 30)).toMatchObject({ kind: "first", earlier: 0 });
  });
  it("is routine at three, or two at the same discount", () => {
    expect(look([check(40, 1, 10), check(30), check(20, 1, 35), check(10)], 1, 20)?.kind).toBe("some");
    expect(look([check(40, 1, 19), check(30), check(20, 1, 21), check(10)], 1, 20)?.kind).toBe("often");
    expect(look([check(60, 1, 10), check(50), check(40, 1, 35), check(30), check(20, 1, 50), check(10)], 1, 20)?.kind).toBe("often");
  });
  it("needs three of a group on sale together, not one", () => {
    expect(look([check(20, 2), check(10)], 8)?.earlier).toBe(0);
    expect(look([check(20, 3), check(10)], 8)?.earlier).toBe(1);
  });
  it("does not claim 90 days after a long gap between checks", () => {
    const every = Array.from({ length: 90 }, (_, i) => check(90 - i));
    const watched = (checks: EarlierCheck[]) => saleHistory({ checks, since: ago(200) }, { products: 1, pct: 20 }, NOW)?.full;
    expect(watched(every)).toBe(true);
    expect(watched(every.filter((_, i) => i < 40 || i > 46))).toBeUndefined();
  });
  it("says nothing without an earlier check", () => expect(look([])).toBeUndefined());
});

describe("offers in ads", () => {
  const offer = (text: string) => offerIn({ text, catalogue: false });
  const page = (text: string) => `<main>${"Words about the product. ".repeat(40)}${text}</main>`;

  it("reads the plain ones", () => {
    expect(offer("Up to 40% off sitewide")).toEqual({ words: "Up to 40% off", kind: "percent", value: 40 });
    expect(offer("Get $20 off today")).toMatchObject({ kind: "amount", value: 20 });
    expect(offer("Buy one, get one free")).toMatchObject({ kind: "bogo" });
    expect(offer("100% cotton")).toBeNull();
    expect(offerIn({ text: "30% off", catalogue: true })).toBeNull();
  });
  it("never lets an ad's words close a quote or open a tag", () => {
    expect(offer('Buy one "<b>" get one free')?.words).not.toMatch(/["<>]/);
  });
  it.each([
    ["the same percent", "30% off", "Save 30% today", true],
    ["two prices that far apart", "30% off", "$70.00 $100.00", true],
    ["another percent", "30% off", "Save 15% today", false],
    ["an amount as a difference", "$20 off", "$80.00 $100.00", true],
    ["no sign of the amount", "$20 off", "$100.00", false],
    ["no sign of a gift", "free gift", "$100.00", false],
  ])("%s", (_what, text, body, expected) => expect(pageShows(offer(text)!, page(body), [])).toBe(expected));
  it("cannot say from a page that is nearly empty", () => expect(pageShows(offer("30% off")!, "<main>Loading</main>", [])).toBeNull());
});
