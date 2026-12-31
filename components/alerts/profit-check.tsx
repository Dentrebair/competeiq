"use client";

import { useState } from "react";

import { noteAction } from "@/app/actions/follow-ups";
import { ProfitCalculator } from "@/components/calculator/calculator";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/field";
import { matchedProduct, startFor } from "@/lib/calculator/start";
import { deliveredLine, shortAnswer } from "@/lib/calculator/words";
import type { DecisionProfile } from "@/lib/decision-context";
import type { Alert } from "@/lib/types/database";

/** Under a competitor's sale or price cut: what matching it would do to the owner's profit. */
export function ProfitCheck({ alert, profile }: { alert: Alert; profile: DecisionProfile | null }) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState("");
  const products = profile?.hero_products ?? [];
  const known = matchedProduct(alert.matched_product, products);
  const product = known ?? (picked ? matchedProduct(picked, products) : null);
  const start = startFor({ ...alert, matched_product: product?.title ?? null }, profile);
  if (!start?.cut) return null;
  const currency = profile?.currency ?? null;
  const delivered = deliveredLine(alert, product, currency);
  return (
    <section className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl bg-green-wash px-4 py-3.5">
      <p className="min-w-0 flex-1 basis-56 text-base leading-snug text-ink">
        {shortAnswer(product, start.cut, currency) ?? `Should you match ${start.cut}% off? See what it would leave you.`}
        {delivered ? <span className="mt-1 block text-sm text-ink-muted">{delivered}</span> : null}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        {known || products.length === 0 ? null : (
          <Select label="Your closest product" value={picked} onChange={(event) => setPicked(event.target.value)} className="max-w-56">
            <option value="">Your closest product</option>
            {products.map(({ title }) => (
              <option key={title} value={title}>
                {title}
              </option>
            ))}
          </Select>
        )}
        <Button
          tone="green"
          size="sm"
          icon="target"
          onClick={() => {
            setOpen(true);
            void noteAction(alert.id, "open_calculator").catch(() => {});
          }}
        >
          Check my profit
        </Button>
      </div>
      {open ? (
        <Dialog label="Match or bundle" title="What would matching cost you?" width="wide" startAtTop onClose={() => setOpen(false)}>
          <ProfitCalculator start={start} costs={product?.costs} />
        </Dialog>
      ) : null}
    </section>
  );
}
