import { visibleText } from "@/lib/store-reader";

import type { Ad } from "./library";

/**
 * Whether the page an ad opens shows what the ad promised. A hint to check by hand, never a
 * finding: the offer may appear at checkout, or be drawn in the browser. So everything that
 * might explain it away counts as "shown", and an ad with a code is left alone.
 */

export type Offer = { words: string; kind: "percent" | "amount" | "bogo" | "gift"; value: number };

const PERCENT = /(up to\s+)?(\d{1,2})\s?%\s*(?:off|discount)/i;
const AMOUNT = /[$£€₹]\s?(\d[\d,]*(?:\.\d{2})?)\s+off\b/i;
const BOGO = /\b(?:bogo|buy\s+(?:one|two|1|2)\W[^.!?]{0,20}\bget\s+(?:one|1|two|2)\b[^.!?]{0,12})/i;
const GIFT = /\bfree\s+gift\b/i;
const NEEDS_CODE = /\bcode\b|\bcoupon\b|\bvoucher\b/i;

/** These words are somebody else's, so anything that could end a quote or a tag is dropped. */
const tidy = (words: string) => words.replace(/["<>]/g, "").replace(/\s+/g, " ").trim();

/** The first plain offer an ad makes, or null when it makes none or needs a code. */
export function offerIn(ad: Pick<Ad, "text" | "catalogue">): Offer | null {
  if (ad.catalogue || NEEDS_CODE.test(ad.text)) return null;
  const percent = PERCENT.exec(ad.text);
  if (percent) return { words: tidy(percent[0]), kind: "percent", value: Number(percent[2]) };
  const amount = AMOUNT.exec(ad.text);
  if (amount) return { words: tidy(amount[0]), kind: "amount", value: Number(amount[1].replace(/,/g, "")) };
  const bogo = BOGO.exec(ad.text);
  if (bogo) return { words: tidy(bogo[0]), kind: "bogo", value: 0 };
  return GIFT.test(ad.text) ? { words: "free gift", kind: "gift", value: 0 } : null;
}

/** Shorter than this, the page was mostly drawn in the browser and we read next to nothing. */
const READABLE_CHARS = 600;
const PRICES_COMPARED = 60;
const NEAR_PCT = 1;

const pricesIn = (text: string) => [...new Set([...text.matchAll(/[$£€₹]\s?(\d[\d,]*(?:\.\d{2})?)/g)].map((match) => Number(match[1].replace(/,/g, ""))))].slice(0, PRICES_COMPARED);
/** Two prices on the page that are this far apart, such as an old one crossed out beside the new one. */
const anyPair = (prices: number[], fits: (higher: number, lower: number) => boolean) => prices.some((a) => prices.some((b) => a > b && b > 0 && fits(a, b)));

/** Null when the page could not be read well enough to say. `discounts` are what the store itself is giving, in percent. */
export function pageShows(offer: Offer, html: string, discounts: number[]): boolean | null {
  const text = visibleText(html);
  if (text.length < READABLE_CHARS) return null;
  const prices = pricesIn(text);
  switch (offer.kind) {
    case "percent":
      return (
        new RegExp(`(?<!\\d)${offer.value}\\s?%`).test(text) ||
        // Announcements are often kept in the page's scripts until it loads.
        new RegExp(`(?<!\\d)${offer.value}\\s?%\\s*(?:off|discount)`, "i").test(html) ||
        discounts.some((pct) => pct >= offer.value - NEAR_PCT) ||
        anyPair(prices, (higher, lower) => Math.abs((1 - lower / higher) * 100 - offer.value) <= NEAR_PCT)
      );
    case "amount":
      return prices.includes(offer.value) || anyPair(prices, (higher, lower) => Math.abs(higher - lower - offer.value) < 0.01);
    case "bogo":
      return /\bbogo\b|\bbuy\s+(?:one|two|1|2)\b|\bget\s+(?:one|1)\b|\b2\s+for\s+1\b/i.test(html);
    case "gift":
      return /\bfree\s+gift|\bgift\s+with\b/i.test(html);
  }
}
