"use client";

import { useId, useState, useTransition } from "react";

import { updateMonitoringScope, type CompetitorActionState } from "@/app/actions/competitors";
import { Button } from "@/components/ui/button";
import { Input, Select, Textarea } from "@/components/ui/field";
import { ErrorText } from "@/components/ui/notice";
import {
  COUNT_CHOICES,
  MAX_PRODUCTS_PER_CHECK,
  MAX_SPECIFIC_PRODUCTS,
  checkScopeInput,
  describeChoice,
  describeScopeResult,
  scopeChanges,
  scopeFromColumns,
  scopeToInput,
  type ScopeInput,
} from "@/lib/monitoring-scope";
import type { Competitor, ScrapeRun } from "@/lib/types/database";

/**
 * How many of a competitor's products to monitor. Nothing is chosen in advance, and
 * the note says what the number does and does not mean: until a check has run,
 * nobody knows how many products the store has.
 *
 * The field names are the ones addCompetitor reads, so this works inside a plain form.
 */
export function ProductScopeFields({
  value,
  onChange,
  disabled = false,
  checkedBefore = false,
}: {
  value: ScopeInput;
  onChange: (next: ScopeInput) => void;
  disabled?: boolean;
  /** An existing competitor, where the answer comes from the next check rather than the first. */
  checkedBefore?: boolean;
}) {
  const id = useId();

  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-end gap-2.5">
        <Select
          showLabel
          label="Products to monitor"
          name="products"
          required
          disabled={disabled}
          value={value.choice}
          aria-describedby={`${id}-note`}
          onChange={(event) => onChange({ ...value, choice: event.target.value })}
        >
          <option value="" disabled>
            Choose…
          </option>
          {COUNT_CHOICES.map((count) => (
            <option key={count} value={count}>
              {count} {count === 1 ? "product" : "products"}
            </option>
          ))}
          <option value="custom">Custom number</option>
          <option value="whole_store">Whole store</option>
          <option value="specific">Specific products</option>
        </Select>
        {value.choice === "custom" ? (
          <Input
            name="products_custom"
            type="number"
            inputMode="numeric"
            min={1}
            max={MAX_PRODUCTS_PER_CHECK}
            step={1}
            required
            disabled={disabled}
            aria-label="Number of products"
            placeholder={`1 to ${MAX_PRODUCTS_PER_CHECK}`}
            value={value.custom}
            onChange={(event) => onChange({ ...value, custom: event.target.value })}
            className="w-36"
          />
        ) : null}
      </div>
      {value.choice === "specific" ? (
        <Textarea
          name="products_links"
          required
          rows={3}
          disabled={disabled}
          aria-label="Product links"
          placeholder="https://store.com/products/example"
          value={value.links}
          onChange={(event) => onChange({ ...value, links: event.target.value })}
          className="mt-2.5 block w-full"
        />
      ) : null}
      <p id={`${id}-note`} className="mt-2 max-w-xl text-sm text-ink-muted">
        {note(value.choice, checkedBefore ? "next" : "first")}
      </p>
    </div>
  );
}

function note(choice: string, check: "first" | "next"): string {
  if (choice === "specific") {
    return `Paste up to ${MAX_SPECIFIC_PRODUCTS} product links, one per line. Only these products are checked.`;
  }
  const unknown = `We'll only know how many products this store has after the ${check} check.`;
  if (choice === "whole_store") {
    return `Checks up to ${MAX_PRODUCTS_PER_CHECK} products, and is the only choice that also reports new and removed products. ${unknown}`;
  }
  return `This is the most we'll check, not how many the store sells. We start with its newest products and keep watching those same ones. ${unknown}`;
}

/** One line on the card: what was found once a check has run, and only the choice before that. */
export function ProductScopeStatus({ competitor, run }: { competitor: Competitor; run: ScrapeRun | null }) {
  const choice = describeChoice(scopeFromColumns(competitor));
  const found = run?.collected?.scope;
  const current = run?.scope?.version === competitor.scope_version;

  if (found && current) return <>{describeScopeResult(found)}</>;
  // An earlier run says nothing about a choice saved after it started.
  if (run?.scope && !current) return <>{choice}. This applies from the next check.</>;
  return <>{choice}. We&apos;ll know how many it has after the first check.</>;
}

/** Change the choice for a competitor that is already monitored. */
export function ProductScopeEditor({
  competitor,
  onSaved,
}: {
  competitor: Competitor;
  onSaved: (result: CompetitorActionState) => void;
}) {
  const [value, setValue] = useState<ScopeInput>(() => scopeToInput(competitor, competitor.url));
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  const checked = checkScopeInput(value, competitor.domain);
  const current = scopeFromColumns(competitor);
  const sameNumber = checked.ok && checked.scope.mode === "count" && current.mode === "count" && checked.scope.limit === current.limit;
  const nothingToSave = checked.ok && !scopeChanges(competitor, checked.scope);

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!checked.ok) {
          setError(checked.error);
          return;
        }
        setError(null);
        startTransition(async () => {
          const result = await updateMonitoringScope(competitor.id, value);
          if (result.ok) setSaved(true);
          else setError(result.error);
          onSaved(result);
        });
      }}
      className="rounded-xl border border-border p-5"
    >
      <ProductScopeFields
        value={value}
        checkedBefore
        disabled={pending}
        onChange={(next) => {
          setValue(next);
          setSaved(false);
          setError(null);
        }}
      />
      <ErrorText className="mt-2">{error}</ErrorText>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <Button type="submit" variant={sameNumber ? "outline" : "solid"} disabled={pending || nothingToSave || saved}>
          {pending ? "Saving…" : sameNumber && !saved ? "Pick the newest again" : "Save"}
        </Button>
        {saved ? (
          <span role="status" className="text-sm text-ink-muted">
            Saved. This applies from the next check.
          </span>
        ) : null}
      </div>
    </form>
  );
}
