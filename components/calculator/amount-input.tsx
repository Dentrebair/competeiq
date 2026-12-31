"use client";

import { Field, Input } from "@/components/ui/field";
import { parseAmount } from "@/lib/calculator/amount";

/** A box for money. Says so under itself when what is in it is not an amount. */
export function AmountInput({
  id,
  label,
  hint,
  value,
  onChange,
  className = "",
}: {
  id: string;
  label: string;
  hint?: string;
  value: string;
  onChange: (text: string) => void;
  className?: string;
}) {
  const wrong = value.trim() !== "" && parseAmount(value) === null;
  return (
    <Field id={id} label={label} hint={hint} className={className}>
      <Input
        id={id}
        inputMode="decimal"
        autoComplete="off"
        value={value}
        maxLength={16}
        aria-invalid={wrong}
        aria-describedby={wrong ? `${id}-problem` : undefined}
        onChange={(event) => onChange(event.target.value)}
        className="tabular w-full"
      />
      {wrong ? (
        <p id={`${id}-problem`} className="mt-1 text-sm text-red-ink">
          Enter a number, like 12.50.
        </p>
      ) : null}
    </Field>
  );
}
