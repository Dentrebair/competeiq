import { describe, expect, it } from "vitest";

import { facebookPage, facebookPageIn, librarySearch, readAds, type Ad } from "@/lib/ads/library";
import { adFacts, linkTarget, severityWithAds, type AdLook } from "@/lib/ads/match";
import { adBadge, adLines, factLines } from "@/lib/alert-events";

const HOSTS = ["rival.example"];

/** One ad in each scraper's own words, after their published samples. */
const camel = (over: object = {}) => ({
  adArchiveId: "1234567890",
  isActive: true,
  startDate: 1_765_000_000,
  snapshot: { body: { text: "Meet the gummy that sold out twice. Get yours today." }, title: "Creatine Gummies", linkUrl: "https://rival.example/products/gummies?utm_source=fb", cards: [], ...over },
});
const snake = (over: object = {}) => ({
  ad_archive_id: 1234567891,
  is_active: true,
  start_date_formatted: "2025-12-06",
  snapshot: { body: "Meet the gummy that sold out twice. Get yours today.", title: "Creatine Gummies", link_url: "https://rival.example/products/gummies", ...over },
});

describe("reading ads", () => {
  it("quotes enough of an opening to mean something", () => {
    const [ad] = readAds([camel({ body: { text: "Rich chocolate. Rum-forward flavor. A bold holiday brew." } })]);
    expect(ad.hook).toBe("Rich chocolate. Rum-forward flavor.");
  });

  it("reads both scrapers the same way", () => {
    const [a, b] = readAds([camel(), snake()]);
    for (const ad of [a, b]) {
      expect(ad).toMatchObject({ hook: "Meet the gummy that sold out twice.", started: "2025-12-06", catalogue: false });
      expect(linkTarget(ad.links[0], HOSTS)).toEqual({ kind: "product", handle: "gummies" });
    }
    expect(a.url).toBe("https://www.facebook.com/ads/library/?id=1234567890");
  });

  it("skips ads that have ended, error rows and repeats", () => {
    expect(readAds([{ ...camel(), isActive: false }, { error: "Page not found" }, null, "x", { adArchiveId: "<b>" }, camel(), camel()])).toHaveLength(1);
  });

  it("knows an ad that is filled in from a catalogue, and never shows its placeholder", () => {
    const [ad] = readAds([camel({ body: { text: "{{product.brand}}" }, title: "{{product.name}}" })]);
    expect(ad).toMatchObject({ catalogue: true, hook: null });
  });
});

describe("Facebook pages", () => {
  it.each([
    ["https://www.facebook.com/rival", "https://www.facebook.com/rival"],
    ["facebook.com/rival/", "https://www.facebook.com/rival"],
    ["https://m.facebook.com/Rival.Co?ref=footer", "https://www.facebook.com/Rival.Co"],
    ["https://www.facebook.com/profile.php?id=1000&sk=about", "https://www.facebook.com/profile.php?id=1000"],
    ["https://www.facebook.com/pages/Rival/123/posts", "https://www.facebook.com/pages/Rival/123"],
    ["https://www.facebook.com/sharer/sharer.php?u=x", null],
    ["https://www.facebook.com/", null],
    ["https://facebook.com.evil.example/rival", null],
    ["https://evil.example/facebook.com/rival", null],
    ["javascript:alert(1)", null],
    ["not a page", null],
  ])("%s", (typed, page) => expect(facebookPage(typed)).toBe(page));

  it("takes the one a store links to most, not its share buttons", () => {
    const html = `<a href="https://www.facebook.com/sharer/sharer.php?u=1">Share</a>
      <a href="https://www.facebook.com/theme-maker">x</a><a href="https://facebook.com/rival">f</a>
      <script>{"sameAs":["https:\\/\\/www.facebook.com\\/rival"]}</script>`;
    expect(facebookPageIn(html)).toBe("https://www.facebook.com/rival");
    expect(facebookPageIn("<p>No links</p>")).toBeNull();
  });

  it("puts the store's address in a search without letting it add anything else", () => {
    expect(new URL(librarySearch("a.example&q=b")).searchParams.get("q")).toBe("a.example&q=b");
  });
});

describe("where an ad leads", () => {
  it.each([
    ["https://rival.example/products/gummies", { kind: "product", handle: "gummies" }],
    ["https://www.rival.example/en-gb/collections/all/products/Gummies/?variant=1&utm_x=2#top", { kind: "product", handle: "gummies" }],
    ["https://shop.rival.example/collections/sale", { kind: "collection", handle: "sale" }],
    ["https://rival.example/", { kind: "home" }],
    ["https://rival.example/pages/quiz", { kind: "other" }],
    ["https://l.facebook.com/l.php?u=https%3A%2F%2Frival.example%2Fproducts%2Fgummies", { kind: "product", handle: "gummies" }],
    ["https://notrival.example/products/gummies", null],
    ["https://rival.example.evil.example/products/gummies", null],
    ["nonsense", null],
  ])("%s", (link, target) => expect(linkTarget(link, HOSTS)).toEqual(target));
});

const ad = (over: Partial<Ad> = {}): Ad => ({
  id: "1", text: "Meet the gummy.", hook: "Meet the gummy.", links: ["https://rival.example/products/gummies"], started: "2026-12-12", catalogue: false, url: "https://www.facebook.com/ads/library/?id=1", ...over,
});
const look = (ads: Ad[], over: object = {}): AdLook => ({ ok: true, ads, complete: true, ...over });
const soldOut = (l: AdLook) => adFacts({ event: "sold_out", handles: ["Gummies"] }, l, HOSTS);
const sale = (l: AdLook) => adFacts({ event: "promotion", handles: ["gummies"] }, l, HOSTS);
const other = ad({ id: "2", text: "Our new shaker.", links: ["https://rival.example/products/shaker"] });

describe("the PRD's fallback table: not knowing is never the same as none", () => {
  it("ads point to a sold-out page", () => {
    expect(soldOut(look([ad(), other]))).toMatchObject({ status: "found", count: 1, dead_end: "sold_out", since: "2026-12-12", hooks: ["Meet the gummy."] });
  });
  it("ads were read to the end and none match", () => expect(soldOut(look([other]))).toEqual({ status: "none" }));
  it.each([
    ["nothing came back", look([]), "empty"],
    ["there were more than we read", look([other], { complete: false }), "too_many"],
    ["some are filled in from a catalogue", look([other, ad({ id: "3", catalogue: true, links: ["https://rival.example/"] })]), "catalogue"],
    ["their page is not known", look([other], { searched: true }), "no_page"],
    ["the lookup failed", { ok: false, reason: "failed" } as AdLook, "failed"],
    ["this month's are used up", { ok: false, reason: "limit" } as AdLook, "limit"],
    ["they are switched off", { ok: false, reason: "off" } as AdLook, "off"],
  ])("%s", (_name, l, reason) => {
    const facts = soldOut(l);
    expect(facts).toEqual({ status: "unavailable", reason });
    expect(adBadge({ ads: facts })?.label).toBe("Ads not checked");
    expect(adLines(facts).join(" ")).toMatch(/^We don't know whether/);
  });
  it("says at least when there may be more", () => {
    const facts = soldOut(look([ad()], { complete: false }));
    expect(facts).toMatchObject({ status: "found", at_least: true });
    expect(adLines(facts)[0]).toBe("At least 1 active Meta ad points to this product, running since Dec 12.");
  });
});

describe("a sale", () => {
  it.each([
    ["an ad for the product", ad(), true],
    ["an ad for the offer, to the home page", ad({ text: "20% off everything", links: ["https://rival.example/"] }), true],
    ["an ad for the offer, to a collection", ad({ text: "Use code SAVE", links: ["https://rival.example/collections/all"] }), true],
    ["an ad with no offer, to the home page", ad({ text: "Good coffee.", links: ["https://rival.example/"] }), false],
    ["an offer on something else", ad({ text: "20% off shakers", links: ["https://rival.example/products/shaker"] }), false],
    ["an offer at another shop", ad({ text: "20% off", links: ["https://elsewhere.example/"] }), false],
  ])("%s", (_name, a, backed) => expect(sale(look([a])).status).toBe(backed ? "found" : "none"));

  const promo = (severity: "high" | "medium" | "low", pct: number, facts = {}) => ({ event: "promotion" as const, severity, delta_pct: -pct, facts });
  it("is more urgent with money behind it, calmer without, and unchanged when nobody knows", () => {
    expect(severityWithAds(promo("medium", 20), { status: "found" })).toBe("high");
    expect(severityWithAds(promo("low", 10), { status: "found" })).toBe("medium");
    expect(severityWithAds(promo("high", 20), { status: "none" })).toBe("medium");
    expect(severityWithAds(promo("high", 20), { status: "unavailable" })).toBe("high");
    expect(severityWithAds(promo("high", 20, { also_discounting: ["Other"] }), { status: "none" })).toBe("high");
  });
  it("never lowers a sell-out", () => {
    expect(severityWithAds({ event: "sold_out", severity: "high", delta_pct: null, facts: {} }, { status: "none" })).toBe("high");
  });
});

describe("what an alert says", () => {
  it("does not claim 48 hours when it was told at once", () => {
    const lines = factLines({ event: "removal", facts: { ads: { status: "found", count: 2, dead_end: "missing" } } }).join(" ");
    expect(lines).toContain("2 active Meta ads point to this product");
    expect(lines).toContain("without waiting 48 hours");
    expect(lines).not.toContain("checks at least 48 hours apart");
    expect(factLines({ event: "removal", facts: {} }).join(" ")).toContain("checks at least 48 hours apart");
  });
  it("says whether the page was opened, and gives stock as a plain fact", () => {
    const lines = factLines({ event: "sold_out", facts: { page_check: "opened", stock: { before: 42, now: 0, since: "2026-12-27T00:00:00Z" } } });
    expect(lines).toContain("We opened their product page to confirm this.");
    expect(lines.join(" ")).toMatch(/42 left on .* and 0 now/);
    expect(lines.join(" ")).not.toMatch(/sold 42|sales/i);
  });
});
