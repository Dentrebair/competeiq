import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Ad } from "@/lib/ads/library";
import type { AdLook } from "@/lib/ads/match";
import { adBadge, factLines } from "@/lib/alert-events";
import { offerTags } from "@/lib/offer-facts";
import { severityWithHistory, type EarlierCheck, type Watched } from "@/lib/pipeline/sale-history";
import type { DetectedChange } from "@/lib/pipeline/signal-evaluation";

/** The PRD v2.3 example cases: what the pages, the ads and earlier checks make of a sale or a sell-out. */

const world = vi.hoisted(() => ({ pages: new Map<string, string>(), opened: [] as string[], look: { ok: false, reason: "failed" } as unknown }));
vi.mock("@/lib/polite-get", () => ({
  PAUSE_MS: 0,
  wait: async () => {},
  politeGet: async (url: string) => {
    world.opened.push(url);
    const body = world.pages.get(url);
    return { ok: body !== undefined, status: body === undefined ? 404 : 200, contentType: "text/html", body: body ?? "", finalUrl: url };
  },
}));
vi.mock("@/worker/meta-ads", () => ({ lookAtAds: async () => world.look }));
vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

const { checkAds, confirmStock } = await import("@/worker/evidence");
const { addSaleHistory, addShipping } = await import("@/worker/offers");

const NOW = new Date("2026-12-31T10:00:00Z");
const RIVAL = { id: "c1", name: "Rival", brandId: "b1", domain: "rival.example", url: "https://rival.example", facebookPage: null };
const PAGE = "https://rival.example/products/a";
const change = (over: Partial<DetectedChange>): DetectedChange =>
  ({
    signal_type: "promo_discount", event: "promotion", severity: "high", competitor_id: "c1", competitor_name: "Rival", product_handle: "a", product_title: "A", product_url: PAGE,
    currency: "USD", previous_price: 50, current_price: 40, delta_pct: -20, facts: {}, ...over,
  }) as DetectedChange;
const soldOut = change({ signal_type: "inventory_status", event: "sold_out", previous_price: null, current_price: null, delta_pct: null });
const ad = (text: string, over: Partial<Ad> = {}): Ad => ({ id: "1", text, hook: text, links: [PAGE], started: null, catalogue: false, url: "https://www.facebook.com/ads/library/?id=1", ...over });
const seen = (...ads: Ad[]): AdLook => ({ ok: true, ads, complete: true });
const filler = "Slow roasted in small batches and packed the same day. ".repeat(20);
const daily = (days: number, on: (ago: number) => number | null = () => null): Watched => {
  const at = (ago: number) => new Date(NOW.getTime() - ago * 86_400_000).toISOString();
  const checks: EarlierCheck[] = Array.from({ length: Math.min(days, 90) }, (_, i) => Math.min(days, 90) - i).map((ago) => ({ at: at(ago), discounted: on(ago) === null ? 0 : 1, pct: on(ago) }));
  return { checks, since: at(days) };
};

async function judge(start: DetectedChange, watched: Watched = { checks: [], since: null }) {
  const stock = await confirmStock([start]);
  const { changes } = await checkAds(RIVAL, await addSaleHistory(stock.changes, async () => watched, NOW), []);
  const [last] = await addShipping(changes, RIVAL.url);
  return { ...last, severity: severityWithHistory(last) };
}
const tags = ({ facts }: DetectedChange) => [adBadge(facts)?.label, ...offerTags(facts).map(({ label }) => label)].filter(Boolean);

beforeEach(() => {
  world.pages.clear();
  world.opened = [];
  world.look = { ok: false, reason: "failed" };
});

describe("a sold-out product", () => {
  it("GR-AD-01: a dead button with an ad still running is as urgent as it gets", async () => {
    world.pages.set(PAGE, "<form><button disabled>Sold out</button></form>");
    world.look = seen(ad("Meet it."));
    const result = await judge(soldOut);
    expect([result.severity, ...tags(result)]).toEqual(["high", "Ads to a sold-out page", "No waitlist seen"]);
  });

  it("GR-AD-02: taking preorders makes it less urgent", async () => {
    world.pages.set(PAGE, "<form><button>Preorder, ships 15 Jan</button></form>");
    const result = await judge(soldOut);
    expect([result.severity, ...tags(result)]).toEqual(["medium", "Ads not checked", "Taking preorders"]);
  });

  it("claims nothing about the button when the page does not show one", async () => {
    world.pages.set(PAGE, "<main>Loading</main>");
    expect(tags(await judge(soldOut))).toEqual(["Ads not checked"]);
  });
});

describe("GR-AD-03: how usual a sale is", () => {
  const backed = () => (world.look = seen(ad("Meet it.")));

  it("the first in 90 closely watched days is urgent", async () => {
    backed();
    const result = await judge(change({ severity: "medium", delta_pct: -12, current_price: 44 }), daily(120));
    expect([result.severity, tags(result)]).toEqual(["high", ["Active ads", "First sale in 90 days"]]);
  });

  it("the third at the same discount is routine, so one step less urgent", async () => {
    backed();
    const result = await judge(change({}), daily(120, (ago) => ([20, 60].includes(ago) ? 20 : null)));
    expect([result.severity, tags(result)]).toEqual(["medium", ["Active ads", "Regular sale"]]);
    expect(factLines(result)).toContain("This is the 3rd sale we've seen on this in 90 days, so it looks routine.");
  });

  it("stays urgent when others are discounting the same thing", async () => {
    backed();
    expect((await judge(change({ facts: { also_discounting: ["Other"] } }), daily(120, (ago) => ([20, 60].includes(ago) ? 20 : null)))).severity).toBe("high");
  });

  it("is only the first we have seen when we have not watched for long", async () => {
    const result = await judge(change({ severity: "medium" }), daily(5));
    expect([result.severity, tags(result)]).toEqual(["medium", ["Ads not checked"]]);
    expect(factLines(result)).toContain("This is the first sale we've seen on this, in 5 earlier checks since Dec 26, 2026.");
  });

  it("is not raised when we know nobody is advertising it", async () => {
    world.look = seen(ad("Mugs.", { links: ["https://rival.example/products/mug"] }));
    expect((await judge(change({ severity: "medium" }), daily(120))).severity).toBe("medium");
  });
});

describe("GR-AD-04: an ad and its page", () => {
  beforeEach(() => world.pages.set(PAGE, `<main>${filler} $40.00 <s>$50.00</s></main>`));

  it("says so, as something to check, when the page does not show what the ad promised", async () => {
    world.look = seen(ad("Now 30% off everything."));
    const result = await judge(change({}));
    expect(tags(result)).toEqual(["Active ads", "Ad offer not on page"]);
    expect(factLines(result).join(" ")).toMatch(/"30% off", but we couldn't find that.+Check it yourself/);
  });

  it.each([
    ["the store gives that much", "20% off this week."],
    ["it needs a code", "30% off with code SAVE30."],
    ["there is no offer", "Fresh roast."],
  ])("says nothing when %s", async (_why, text) => {
    world.look = seen(ad(text));
    expect(tags(await judge(change({})))).toEqual(["Active ads"]);
  });

  it("says nothing when the page could not be read", async () => {
    world.pages.set(PAGE, "<main>Loading</main>");
    world.look = seen(ad("Now 30% off everything."));
    expect(tags(await judge(change({})))).toEqual(["Active ads"]);
  });
});

it("GR-AD-05: a failed ad lookup never holds the alert back or claims there are no ads", async () => {
  const result = await judge(change({}));
  expect(result.severity).toBe("high");
  expect(result.facts.ads).toEqual({ status: "unavailable", reason: "failed" });
  expect(factLines(result).join(" ")).not.toMatch(/none of their|no ads/i);
});

describe("shipping", () => {
  const line = async (home: string, over: Partial<DetectedChange> = {}, policy?: string) => {
    world.pages.set(RIVAL.url, home);
    if (policy) world.pages.set("https://rival.example/policies/shipping-policy", policy);
    return factLines(await judge(change(over))).filter((text) => /ship|full price/i.test(text));
  };

  it("points out a cut that costs shoppers their free shipping", async () => {
    expect(await line("<p>Free shipping on orders over $45</p>", {}, "<p>Under that, shipping is a flat fee of $6.</p>")).toEqual([
      "At $40.00 it no longer ships free (that starts at $45.00), so shoppers save less than it looks. With $6.00 shipping it comes to $46.00.",
    ]);
  });
  it("says when the price is all there is to pay", async () => {
    expect(await line("<p>Free U.S. shipping $35+ Free international shipping $60+</p>")).toEqual(["They ship free over $35.00, so $40.00 is the full price."]);
  });
  it("never takes silence for free", async () => {
    expect(await line("<p>Welcome</p>")).toEqual(["We couldn't see what they charge for shipping, so the full price may be higher."]);
  });
  it("is asked for once, however many prices moved, and never for anything else", async () => {
    world.pages.set(RIVAL.url, "<p>Free shipping on orders over $45</p>");
    const both = await addShipping([change({}), change({ event: "price_cut" })], RIVAL.url);
    expect(both.every(({ facts }) => facts.shipping?.status === "free_over")).toBe(true);
    expect(world.opened).toHaveLength(2);
    world.opened = [];
    expect((await addShipping([soldOut], RIVAL.url))[0].facts.shipping).toBeUndefined();
    expect(world.opened).toEqual([]);
  });
});

it("a history that cannot be read leaves the alert as it was", async () => {
  const [result] = await addSaleHistory([change({})], async () => Promise.reject(new Error("down")), NOW);
  expect(result).toEqual(change({}));
});
