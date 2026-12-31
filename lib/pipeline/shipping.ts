import { CURRENCY_SYMBOL, readCues } from "@/lib/blueprint/storefront";
import type { Shipping } from "@/lib/offer-facts";
import { visibleText } from "@/lib/store-reader";

/**
 * What a store says shipping costs, from its home page and, where that says too little, its
 * shipping policy. Not every store says, and then neither do we: never "free" for want of a price.
 */

const FLAT = /\bflat[\s-]+(?:shipping\s+)?(?:rate|fee)\b[^.$£€₹]{0,25}([$£€₹])\s?(\d+(?:\.\d{2})?)/gi;

/** A fee named once, in the store's own money. Two different ones means it depends, on what we cannot tell. */
function flatFee(text: string, currency: string | null): number | undefined {
  const fees = new Set<number>();
  for (const [, symbol, amount] of text.matchAll(FLAT)) {
    if (!currency || CURRENCY_SYMBOL[currency] === symbol) fees.add(Number(amount));
  }
  return fees.size === 1 ? [...fees][0] : undefined;
}

export function shippingFrom(pages: string[], currency: string | null): Shipping {
  const cues = pages.map((html) => readCues(html, currency));
  const over = cues.find((cue) => cue.free_shipping_over !== null)?.free_shipping_over;
  if (over) {
    const flat = pages.map((html) => flatFee(visibleText(html), currency)).find((fee) => fee !== undefined);
    return { status: "free_over", over, ...(flat === undefined ? {} : { flat }) };
  }
  return cues.some((cue) => cue.free_shipping) ? { status: "mentioned" } : { status: "not_shown" };
}
