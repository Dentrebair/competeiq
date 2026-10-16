"use client";

import { useId, useState, type FormEvent } from "react";

import { discoverFromInput, suggestCompetitors } from "@/app/actions/onboarding";
import { useCompetitorDiscovery } from "@/components/discovery/use-competitor-discovery";
import { Panel } from "@/components/page-header";
import { CompetitorPicker } from "@/components/store-setup/competitor-picker";
import { MAX_DESCRIPTION_CHARS, classifyStoreInput } from "@/lib/store-input";
import type { CompetitorSuggestion } from "@/lib/types/database";

/**
 * A quick way to find competitors without leaving the Overview: one box that
 * takes a web address or a description of the business.
 *
 * Same engine as Store Setup (`discoverFromInput`, the shared discovery hook and
 * picker), deliberately different on the page: a single line instead of a full
 * onboarding card, and the compact picker. Store Setup is where an operator sets
 * up properly; this is for checking fast.
 */
export function QuickCheck({
  openSlots,
  savedStoreLabel,
  initialSuggestions,
}: {
  /** Free-tier slots still open. At zero the check still works, but nothing can be added. */
  openSlots: number;
  /** Name or domain of the saved store profile, if one exists. */
  savedStoreLabel: string | null;
  initialSuggestions: CompetitorSuggestion[];
}) {
  const inputId = useId();
  const hintId = useId();
  const discovery = useCompetitorDiscovery(initialSuggestions);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);

  const kind = classifyStoreInput(value);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (kind === "empty" || discovery.finding) return;
    setError(null);
    const failure = await discovery.run(() => discoverFromInput(value));
    if (failure) setError(failure);
  };

  const searchFromSavedStore = async () => {
    setError(null);
    const failure = await discovery.run(suggestCompetitors);
    if (failure) setError(failure);
  };

  return (
    <Panel className="p-5">
      <p className="eyebrow">Quick check</p>
      <h2 className="mt-1.5 text-xl font-bold tracking-tight text-ink">Find competitors worth watching</h2>

      <form onSubmit={submit} className="mt-3">
        <label htmlFor={inputId} className="sr-only">
          Your website address, or a description of your business
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id={inputId}
            type="text"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            maxLength={MAX_DESCRIPTION_CHARS}
            disabled={discovery.finding}
            aria-describedby={hintId}
            placeholder="yourstore.com, or describe what you sell and to whom"
            className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-4 py-2.5 text-base text-ink placeholder:text-ink-faint focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={kind === "empty" || discovery.finding}
            className="whitespace-nowrap rounded-lg bg-accent px-5 py-2.5 text-base font-semibold text-accent-contrast transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {discovery.finding ? "Checking…" : "Check"}
          </button>
        </div>

        {openSlots === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">
            Your free-tier competitor slots are all in use. You can still check who matches, but adding one needs a free
            slot.
          </p>
        ) : null}

        <p id={hintId} className="mt-2 text-sm text-ink-faint">
          {kind === "url"
            ? "Reading this as a website address."
            : kind === "description"
              ? "Reading this as a description of your business."
              : "A website address or a few words about your business. Saved as your store profile."}
          {savedStoreLabel ? (
            <>
              {" "}
              <button
                type="button"
                onClick={() => void searchFromSavedStore()}
                disabled={discovery.finding}
                className="font-medium text-accent underline-offset-4 hover:underline disabled:opacity-60"
              >
                Use my saved store ({savedStoreLabel})
              </button>
            </>
          ) : null}
        </p>
      </form>

      {error ? (
        <p role="alert" className="mt-3 rounded-lg border border-sev-critical bg-sev-critical-wash px-4 py-3 text-sm font-medium text-sev-critical">
          {error}
        </p>
      ) : null}

      <CompetitorPicker
        variant="compact"
        suggestions={discovery.suggestions}
        rejected={discovery.rejected}
        belowThreshold={discovery.belowThreshold}
        strongMatches={discovery.strongMatches}
        hasSearched={discovery.hasSearched}
        openSlots={openSlots}
        searching={discovery.finding}
        onSearchAgain={() => void searchFromSavedStore()}
        onResolved={(ids) => discovery.remove(ids)}
      />
    </Panel>
  );
}
