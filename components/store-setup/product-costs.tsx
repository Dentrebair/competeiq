"use client";

import { useId, useState } from "react";

import { AmountInput } from "@/components/calculator/amount-input";
import { Select } from "@/components/ui/field";
import { Fold } from "@/components/ui/fold";
import { amountText, parseAmount } from "@/lib/calculator/amount";
import { NO_COSTS, STOCK_LABEL, type HeroProduct, type ProductCosts, type StockLevel } from "@/lib/merchant-profile";

type AmountKey = Exclude<keyof ProductCosts, "stock">;

const AMOUNTS: { key: AmountKey; label: string; hint?: string }[] = [
  { key: "unit_cost", label: "Cost to make or buy one" },
  { key: "order_cost", label: "Shipping and fees per order", hint: "Packing, postage and card fees." },
  { key: "extra_item_cost", label: "Extra shipping for a second item" },
  { key: "shipping_charged", label: "Shipping your customer pays", hint: "For one item. 0 if it's free." },
  { key: "min_profit", label: "Lowest profit per order", hint: "Advice won't tell you to go under it." },
  { key: "lowest_price", label: "Lowest price", hint: "Enough by itself, if you'd rather not share costs." },
];

/** NaN for something that is not an amount: saving then says so, instead of quietly dropping it. */
const read = (text: string): number | null => (text.trim() === "" ? null : (parseAmount(text) ?? Number.NaN));

/** What one product costs and how low they will go. Folded away, because none of it is needed. */
export function ProductCostsFields({ product, onChange }: { product: HeroProduct; onChange: (costs: ProductCosts) => void }) {
  const id = useId();
  const costs = product.costs ?? NO_COSTS;
  const [text, setText] = useState(() => Object.fromEntries(AMOUNTS.map(({ key }) => [key, amountText(costs[key])])) as Record<AmountKey, string>);
  const given = Object.values(costs).filter((value) => value !== null).length;

  return (
    <Fold title="Costs and limits" hint={given ? `${given} filled in. Only you see these` : "Optional. Only you see these"} className="w-full basis-full">
      <div className="grid gap-4 @2xl:grid-cols-2 @2xl:items-end">
        {AMOUNTS.map(({ key, label, hint }) => (
          <AmountInput
            key={key}
            id={`${id}-${key}`}
            label={label}
            hint={hint}
            value={text[key]}
            onChange={(next) => {
              setText((now) => ({ ...now, [key]: next }));
              onChange({ ...costs, [key]: read(next) });
            }}
          />
        ))}
        <Select showLabel label="How much do you have?" value={costs.stock ?? ""} onChange={(event) => onChange({ ...costs, stock: (event.target.value || null) as StockLevel | null })}>
          <option value="">Not given</option>
          {(Object.keys(STOCK_LABEL) as StockLevel[]).map((level) => (
            <option key={level} value={level}>
              {STOCK_LABEL[level]}
            </option>
          ))}
        </Select>
      </div>
      <p className="mt-4 text-sm text-ink-muted">Used to work out your profit and to keep advice above your limits. Costs never go to the AI, or into emails and Slack.</p>
    </Fold>
  );
}
