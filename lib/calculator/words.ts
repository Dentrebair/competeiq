import { formatPrice } from "@/lib/format";
import type { Shipping } from "@/lib/offer-facts";

import { cutPrice, matchOrBundle, type MarginResult, type SavedCosts } from "./margin";

/** What the calculator's figures come down to. Written by code, so it can only say what they say. */

export type Verdict = { tone: "stop" | "careful" | "fine"; title: string; lines: string[] };

const more = (pct: number) => (pct >= 1000 ? "more than 10 times the orders" : `${pct}% more orders`);

/** What is weighed against matching: a pack of so many, or shipping on the house. */
export type Instead = number | "free_shipping";

export function verdict({ hold, match, bundle, freeShipping }: MarginResult, instead: Instead, currency: string | null): Verdict {
  const money = (value: number) => formatPrice(value, currency) ?? "";
  if (hold.profit <= 0) {
    return { tone: "stop", title: "You already lose money at full price", lines: ["Check your costs before answering anybody's sale."] };
  }

  const lines: string[] = [];
  let title: string;
  let tone: Verdict["tone"];
  if (match.price === hold.price) {
    title = "No cut, no change";
    tone = "fine";
    lines.push("Move the first slider to see what a cut would cost you.");
  } else if (match.status === "loses_money") {
    title = "Don't match it";
    tone = "stop";
    lines.push(`At ${money(match.price)} you lose ${match.profit === 0 ? "all your profit" : money(-match.profit)} on every order. More orders make it worse.`);
  } else {
    const orders = `You'd need ${more(match.extraOrdersPct ?? 0)} to earn the same.`;
    if (match.status === "below_limit") {
      title = "Matching breaks your limit";
      tone = "stop";
    } else {
      title = "Matching costs you";
      tone = "careful";
    }
    lines.push(`Profit drops from ${money(hold.profit)} to ${money(match.profit)} an order. ${orders}`);
  }

  if (instead === "free_shipping") {
    if (!freeShipping) lines.push("Add what you charge for shipping today to see what giving it away costs.");
    else if (freeShipping.given === 0) lines.push("You already ship for free, so there is nothing to give away.");
    else if (freeShipping.status === "loses_money") lines.push(`Free shipping would cost you ${money(freeShipping.given)} an order, more than you make.`);
    else {
      const limit = freeShipping.status === "below_limit" ? " That's below your limit." : "";
      const cheaper = match.price < hold.price && freeShipping.profit > match.profit ? `, ${money(freeShipping.profit - match.profit)} less than matching` : "";
      lines.push(`Free shipping costs you ${money(freeShipping.given)} an order${cheaper}.${limit}`);
      if (freeShipping.extraOrdersPct) lines.push(`With free shipping you'd need ${freeShipping.extraOrdersPct}% more orders to earn the same.`);
    }
    return { tone, title, lines };
  }
  const pack = `A ${instead}-pack at ${money(bundle.price)}`;
  if (bundle.status === "loses_money") lines.push(`${pack} loses money. Raise its price.`);
  else if (bundle.vsHold > 0) lines.push(`${pack} earns ${money(bundle.vsHold)} more per order than selling one.`);
  else lines.push(`${pack} earns less than selling one at full price.`);
  return { tone, title, lines };
}

/**
 * One line for the top of an alert, from what the owner saved about the product it touches.
 * Null when they saved too little to say anything about their profit.
 */
export function shortAnswer(
  product: { title: string; price: number | null; costs?: SavedCosts } | null,
  cutPct: number,
  currency: string | null,
): string | null {
  const costs = product?.costs;
  if (!product || product.price === null || !costs) return null;
  const money = (value: number) => formatPrice(value, currency) ?? "";
  if (costs.unit_cost !== null && costs.order_cost !== null) {
    const { hold, match } = matchOrBundle({
      price: product.price,
      unitCost: costs.unit_cost,
      orderCost: costs.order_cost,
      shippingCharged: costs.shipping_charged,
      minProfit: costs.min_profit,
      lowestPrice: costs.lowest_price,
      cutPct,
      // Only the first two choices are read here.
      bundleQty: 1,
      bundlePrice: product.price,
    });
    if (hold.profit <= 0) return null;
    const effect =
      match.status === "loses_money"
        ? `Matching ${cutPct}% would lose money on every ${product.title} order.`
        : `Matching ${cutPct}% takes your profit on ${product.title} from ${money(hold.profit)} to ${money(match.profit)} an order.`;
    return match.status === "below_limit" ? `${effect} That's below your limit.` : effect;
  }
  const after = cutPrice(product.price, cutPct);
  return costs.lowest_price !== null && after < costs.lowest_price ? `Matching ${cutPct}% takes ${product.title} to ${money(after)}, below your lowest price of ${money(costs.lowest_price)}.` : null;
}

/** What a shopper really pays for one of each, shipping included. Null unless both are known in the same money. */
export function deliveredLine(
  alert: { current_price: number | null; currency: string | null; facts?: { shipping?: Shipping } | null },
  product: { title: string; price: number | null; costs?: { shipping_charged: number | null } } | null,
  currency: string | null,
): string | null {
  const theirs = alert.facts?.shipping;
  const charged = product?.costs?.shipping_charged ?? null;
  if (theirs?.status !== "free_over" || alert.current_price === null || !product || product.price === null || charged === null) return null;
  if (!currency || alert.currency?.toUpperCase() !== currency.toUpperCase()) return null;
  const extra = alert.current_price >= theirs.over ? 0 : theirs.flat;
  if (extra === undefined) return null;
  return `With shipping, theirs is ${formatPrice(alert.current_price + extra, currency)} and yours is ${formatPrice(product.price + charged, currency)}.`;
}
