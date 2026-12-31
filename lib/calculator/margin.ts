/**
 * "Should I match their discount, or sell a bundle?" in plain arithmetic.
 *
 * Every profit figure in the product comes from here. The AI never works one out, and is
 * never told what the owner's costs are. Client-safe: the sliders run this in the browser.
 */

export interface MarginInput {
  /** What one sells for today. */
  price: number;
  /** What it costs to make or buy one. */
  unitCost: number;
  /** Packing, shipping and card fees for one order. */
  orderCost: number;
  /** What each further item adds to the same box. Nothing when left out. */
  extraItemCost?: number | null;
  /** What the customer pays on top for shipping today. Counts as money in, until it is given away. */
  shippingCharged?: number | null;
  /** The least they want to make on an order, before ads. */
  minProfit?: number | null;
  /** A price they never go below. */
  lowestPrice?: number | null;
  /** The cut being considered, 0 to 100. */
  cutPct: number;
  bundleQty: number;
  bundlePrice: number;
  /** What ads cost for each order. Left out, every figure is profit before ads. */
  adCost?: number | null;
}

/** `below_limit` still makes money, but less than the owner said they would accept. */
export type CutStatus = "ok" | "below_limit" | "loses_money";

export interface MarginResult {
  afterAds: boolean;
  hold: { price: number; profit: number };
  match: {
    price: number;
    profit: number;
    status: CutStatus;
    /** How many times the orders, for the same total profit. Null when no number of orders would do it. */
    breakEven: number | null;
    extraOrdersPct: number | null;
  };
  bundle: { price: number; unitPrice: number; profit: number; profitPerItem: number; vsHold: number; status: CutStatus };
  /** Same price, and shipping on the house. Null when they did not say what they charge for it. */
  freeShipping: { profit: number; given: number; status: CutStatus; extraOrdersPct: number | null } | null;
}

const cents = (value: number) => Math.round(value * 100) / 100;
export const cutPrice = (price: number, pct: number) => cents(price * (1 - pct / 100));

/**
 * The limits are about the price, so they are held against profit before ads. Compared with
 * profit after ads, entering an ad cost would break a limit without any cut at all.
 */
function status(profit: number, beforeAds: number, price: number | null, { minProfit, lowestPrice }: Pick<MarginInput, "minProfit" | "lowestPrice">): CutStatus {
  if (profit <= 0) return "loses_money";
  if (minProfit != null && beforeAds < minProfit) return "below_limit";
  if (lowestPrice != null && price !== null && price < lowestPrice) return "below_limit";
  return "ok";
}

export function matchOrBundle(input: MarginInput): MarginResult {
  const ads = input.adCost ?? 0;
  const charged = input.shippingCharged ?? 0;
  const oneOrder = input.unitCost + input.orderCost - charged;

  const hold = cents(input.price - oneOrder - ads);
  const price = cutPrice(input.price, input.cutPct);
  const matched = cents(price - oneOrder - ads);
  const comparable = hold > 0 && matched > 0;

  const boxed = input.bundleQty * input.unitCost + input.orderCost - charged + (input.bundleQty - 1) * (input.extraItemCost ?? 0);
  const bundled = cents(input.bundlePrice - boxed - ads);
  const shippedFree = cents(hold - charged);

  return {
    afterAds: input.adCost != null,
    hold: { price: input.price, profit: hold },
    match: {
      price,
      profit: matched,
      status: status(matched, cents(price - oneOrder), price, input),
      breakEven: comparable ? cents(hold / matched) : null,
      extraOrdersPct: comparable ? Math.round((hold / matched - 1) * 100) : null,
    },
    bundle: {
      price: input.bundlePrice,
      unitPrice: cents(input.bundlePrice / input.bundleQty),
      profit: bundled,
      profitPerItem: cents(bundled / input.bundleQty),
      vsHold: cents(bundled - hold),
      // A lowest price is for selling one, so it says nothing about a pack.
      status: status(bundled, cents(input.bundlePrice - boxed), null, input),
    },
    freeShipping:
      input.shippingCharged != null
        ? {
            profit: shippedFree,
            given: charged,
            status: status(shippedFree, cents(shippedFree + ads), null, input),
            extraOrdersPct: hold > 0 && shippedFree > 0 ? Math.round((hold / shippedFree - 1) * 100) : null,
          }
        : null,
  };
}

/** What an owner may have saved about a product, as far as these sums need it. */
export type SavedCosts = { unit_cost: number | null; order_cost: number | null; shipping_charged?: number | null; min_profit: number | null; lowest_price: number | null };

/** Whether a cut this deep breaks what the owner said they would accept. Works from whatever they gave. */
export function cutBreaksLimit(
  price: number | null,
  costs: SavedCosts | null | undefined,
  pct: number,
): boolean {
  if (price === null || !costs || pct <= 0) return false;
  const after = cutPrice(price, pct);
  if (costs.lowest_price !== null && after < costs.lowest_price) return true;
  if (costs.unit_cost === null || costs.order_cost === null) return false;
  const profit = cents(after + (costs.shipping_charged ?? 0) - costs.unit_cost - costs.order_cost);
  return status(profit, profit, after, { minProfit: costs.min_profit, lowestPrice: costs.lowest_price }) !== "ok";
}

/** A pack that is a clear offer without giving much away: about a sixth off, in whole money. */
export const suggestedBundlePrice = (price: number, qty: number) => {
  const target = price * qty * 0.84;
  return target >= 10 ? Math.round(target) : cents(target);
};
