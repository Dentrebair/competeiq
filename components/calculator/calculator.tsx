"use client";

import { useId, useState } from "react";

import { AmountInput } from "@/components/calculator/amount-input";
import { textLink } from "@/components/ui/button";
import { Select } from "@/components/ui/field";
import { Fold } from "@/components/ui/fold";
import { INK, TINT, type Hue } from "@/components/ui/hue";
import { Segmented } from "@/components/ui/segmented";
import { amountText, parseAmount } from "@/lib/calculator/amount";
import { matchOrBundle, suggestedBundlePrice, type CutStatus, type MarginResult } from "@/lib/calculator/margin";
import type { CalculatorStart } from "@/lib/calculator/start";
import { verdict, type Instead, type Verdict } from "@/lib/calculator/words";
import { formatPrice } from "@/lib/format";
import type { ProductCosts } from "@/lib/merchant-profile";

const CURRENCIES = ["USD", "EUR", "GBP", "INR", "CAD", "AUD"];
const EXAMPLE = { price: "40", unit: "17", order: "6", charged: "5" };
const USUAL_CUT = 20;
const USUAL_MAX = 40;
const DEFAULT_PACK = 2;
const INSTEAD: { value: string; label: string }[] = [
  { value: "2", label: "2-pack" },
  { value: "3", label: "3-pack" },
  { value: "free_shipping", label: "Free shipping" },
];

const TONE: Record<Verdict["tone"], Hue> = { stop: "red", careful: "amber", fine: "blue" };

/**
 * "Should I match it, or sell a bundle?" Everything is worked out here in the browser, so
 * nothing typed into it is sent anywhere.
 */
export function ProfitCalculator({ start = {}, costs = null }: { start?: CalculatorStart; costs?: ProductCosts | null }) {
  const id = useId();
  const [price, setPrice] = useState(amountText(start.price));
  const [unit, setUnit] = useState(amountText(costs?.unit_cost));
  const [order, setOrder] = useState(amountText(costs?.order_cost));
  const [extra, setExtra] = useState(amountText(costs?.extra_item_cost));
  const [ads, setAds] = useState("");
  const [minProfit, setMinProfit] = useState(amountText(costs?.min_profit));
  const [lowest, setLowest] = useState(amountText(costs?.lowest_price));
  const [cut, setCut] = useState(start.cut ?? USUAL_CUT);
  const [charged, setCharged] = useState(amountText(costs?.shipping_charged));
  const [instead, setInstead] = useState<Instead>(DEFAULT_PACK);
  const pack = instead === "free_shipping" ? DEFAULT_PACK : instead;
  // Follows the price until they choose their own.
  const [packPrice, setPackPrice] = useState<string | null>(null);
  const [currency, setCurrency] = useState(start.currency ?? start.theirCurrency ?? "USD");

  const amount = { price: parseAmount(price), unit: parseAmount(unit), order: parseAmount(order) };
  const suggested = amount.price ? suggestedBundlePrice(amount.price, pack) : null;
  const bundlePrice = packPrice === null ? suggested : parseAmount(packPrice);
  const ready = Boolean(amount.price) && amount.unit !== null && amount.order !== null && Boolean(bundlePrice);
  const result = ready
    ? matchOrBundle({
        price: amount.price!,
        unitCost: amount.unit!,
        orderCost: amount.order!,
        extraItemCost: parseAmount(extra),
        shippingCharged: parseAmount(charged),
        minProfit: parseAmount(minProfit),
        lowestPrice: parseAmount(lowest),
        adCost: parseAmount(ads),
        cutPct: cut,
        bundleQty: pack,
        bundlePrice: bundlePrice!,
      })
    : null;
  const blank = !price && !unit && !order;
  // Opened with everything known already, so on a phone the answer comes before the boxes.
  const answerFirst = Boolean(start.price) && typeof costs?.unit_cost === "number" && typeof costs.order_cost === "number";
  // A deeper sale than the slider usually reaches still has to fit on it.
  const maxCut = Math.max(USUAL_MAX, Math.ceil((start.cut ?? 0) / 5) * 5);

  return (
    <div className="@container">
      <RivalMove start={start} />
      <div className="grid gap-x-10 gap-y-7 @3xl:grid-cols-2">
        <div className="min-w-0">
          <div className="flex items-end justify-between gap-3">
            <h3 className="font-display text-lg font-bold tracking-tight">{start.product ?? "Your product"}</h3>
            {start.currency ? null : (
              <Select label="Currency" value={currency} onChange={(event) => setCurrency(event.target.value)}>
                {[...new Set([currency, ...CURRENCIES])].map((code) => (
                  <option key={code}>{code}</option>
                ))}
              </Select>
            )}
          </div>
          <div className="mt-4 grid gap-4 @md:grid-cols-3 @md:items-end">
            <AmountInput id={`${id}-price`} label="Your price" value={price} onChange={setPrice} />
            <AmountInput id={`${id}-unit`} label="Cost to make or buy" value={unit} onChange={setUnit} />
            <AmountInput id={`${id}-order`} label="Shipping and fees" value={order} onChange={setOrder} />
          </div>
          <p className="mt-2 text-sm text-ink-muted">Shipping and fees: what one order costs you to pack, send and charge to a card.</p>

          <div className="mt-6">
            <label htmlFor={`${id}-cut`} className="flex items-baseline justify-between gap-3 text-base font-semibold">
              If I cut my price by
              <output htmlFor={`${id}-cut`} className="tabular font-display text-2xl font-light">
                {cut}%
              </output>
            </label>
            <input
              id={`${id}-cut`}
              type="range"
              min={0}
              max={maxCut}
              value={cut}
              onChange={(event) => setCut(Number(event.target.value))}
              className="mt-1 h-11 w-full cursor-pointer accent-accent"
            />
          </div>

          <div className="mt-4 flex flex-wrap items-end gap-x-4 gap-y-3">
            <div>
              <p className="mb-2 text-base font-semibold">Or offer this instead</p>
              <Segmented
                label="What to offer instead"
                value={String(instead)}
                onChange={(next) => {
                  setInstead(next === "free_shipping" ? next : Number(next));
                  setPackPrice(null);
                }}
                options={INSTEAD}
              />
            </div>
            {instead === "free_shipping" ? (
              <AmountInput id={`${id}-charged`} label="Shipping you charge" value={charged} onChange={setCharged} className="w-40" />
            ) : (
              <AmountInput id={`${id}-pack`} label="Bundle price" value={packPrice ?? amountText(suggested)} onChange={setPackPrice} className="w-40" />
            )}
          </div>

          <Fold title="Ads and limits" hint={ads ? "Ads included" : "Optional"} className="mt-6">
            <div className="grid gap-4 @md:grid-cols-2 @md:items-end">
              <AmountInput id={`${id}-ads`} label="Ad cost per order" value={ads} onChange={setAds} />
              <AmountInput id={`${id}-extra`} label="Cost to ship each extra item" value={extra} onChange={setExtra} />
              {instead === "free_shipping" ? null : <AmountInput id={`${id}-charged`} label="Shipping you charge" value={charged} onChange={setCharged} />}
              <AmountInput id={`${id}-min`} label="Lowest profit you'd accept" value={minProfit} onChange={setMinProfit} />
              <AmountInput id={`${id}-lowest`} label="Lowest price you'd accept" value={lowest} onChange={setLowest} />
            </div>
          </Fold>
        </div>

        <div className={`min-w-0 ${answerFirst ? "order-first @3xl:order-none" : ""}`}>
          {result ? (
            <Answer result={result} instead={instead} currency={currency} extraGiven={parseAmount(extra) !== null} />
          ) : (
            <div className="rounded-xl bg-blue-wash p-5 text-base">
              <p className="font-semibold">Fill in your price and two costs.</p>
              <p className="mt-1 text-ink-muted">You&apos;ll see what each choice leaves you.</p>
              {blank ? (
                <button
                  type="button"
                  onClick={() => {
                    setPrice(EXAMPLE.price);
                    setUnit(EXAMPLE.unit);
                    setOrder(EXAMPLE.order);
                    // Only where it is asked for, so the plain example stays about the cut.
                    if (instead === "free_shipping") setCharged(EXAMPLE.charged);
                  }}
                  className={`mt-3 min-h-11 ${textLink}`}
                >
                  Show me an example
                </button>
              ) : null}
            </div>
          )}
        </div>
      </div>
      <p className="mt-6 text-sm text-ink-muted">Worked out on your device. Nothing you type here is sent or saved.</p>
    </div>
  );
}

/** Their move, when the calculator was opened from one. */
function RivalMove({ start }: { start: CalculatorStart }) {
  if (!start.rival || !start.cut) return null;
  const before = formatPrice(start.before, start.theirCurrency);
  const after = formatPrice(start.after, start.theirCurrency);
  return (
    <p className="mb-6 rounded-xl bg-orange-wash px-4 py-3 text-base text-orange-ink">
      <span className="font-semibold">{start.rival}</span>: {start.item ? `${start.item}, ` : ""}
      {before && after ? `${before} to ${after}, ` : ""}
      {start.cut}% off.
    </p>
  );
}

const FLAG: Record<CutStatus, string | null> = { ok: null, below_limit: "Below your limit", loses_money: "Loses money" };

function Answer({ result, instead, currency, extraGiven }: { result: MarginResult; instead: Instead; currency: string; extraGiven: boolean }) {
  const { hold, match, bundle, freeShipping, afterAds } = result;
  const { tone, title, lines } = verdict(result, instead, currency);
  const money = (value: number) => formatPrice(value, currency) ?? "";
  return (
    <div aria-live="polite">
      <div className={`rounded-xl p-5 ${TINT[TONE[tone]]}`}>
        <h3 className="font-display text-2xl font-bold leading-tight tracking-tight">{title}</h3>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-base leading-snug text-ink">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <p className="eyebrow mt-6 text-ink-muted">{afterAds ? "Profit per order, after ads" : "Profit per order, before ad spend"}</p>
      <dl className="mt-1 divide-y divide-border">
        <Choice name="Keep your price" price={money(hold.price)} profit={hold.profit} money={money} />
        <Choice name="Match them" price={money(match.price)} profit={match.profit} flag={FLAG[match.status]} money={money} />
        {instead !== "free_shipping" ? (
          <Choice name={`Sell a ${instead}-pack`} price={`${money(bundle.price)}, ${money(bundle.unitPrice)} each`} profit={bundle.profit} flag={FLAG[bundle.status]} money={money} />
        ) : freeShipping?.given ? (
          <Choice name="Ship it free" price={`${money(hold.price)}, shipping included`} profit={freeShipping.profit} flag={FLAG[freeShipping.status]} money={money} />
        ) : null}
      </dl>
      <Fold title="How this is worked out" className="mt-2">
        <ul className="list-disc space-y-1.5 pl-5 text-sm text-ink-muted">
          <li>Profit is the price, plus any shipping you charge, minus what the item costs, minus shipping and fees.</li>
          <li>&quot;Earn the same&quot; compares with keeping your price and losing no orders. Nobody can tell you how many you would lose.</li>
          {extraGiven || instead === "free_shipping" ? null : <li>A bundle is counted as costing no more to ship than one item. Add the extra under Ads and limits.</li>}
        </ul>
      </Fold>
    </div>
  );
}

const Choice = ({ name, price, profit, flag, money }: { name: string; price: string; profit: number; flag?: string | null; money: (value: number) => string }) => (
  <div className="flex items-center justify-between gap-4 py-3">
    <dt className="min-w-0">
      <span className="block text-base font-semibold">{name}</span>
      <span className="tabular block text-sm text-ink-muted">{price}</span>
      {flag ? <span className={`block text-sm font-semibold ${INK.red}`}>{flag}</span> : null}
    </dt>
    <dd className={`tabular font-display text-4xl font-light tracking-tight ${profit > 0 ? "" : INK.red}`}>{money(profit)}</dd>
  </div>
);
