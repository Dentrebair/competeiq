"use client";

import { useId, useState, type FormEvent } from "react";

import { DiscoveryProgress } from "@/components/discovery/discovery-progress";
import { useDiscovery } from "@/components/discovery/use-discovery";
import { Panel } from "@/components/page-header";
import { Button, textLink } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { CompetitorPicker } from "@/components/store-setup/competitor-picker";
import { MAX_DESCRIPTION_CHARS, classifyStoreInput } from "@/lib/store-input";
import type { CompetitorSuggestion } from "@/lib/types/database";

/**
 * A quick way to find competitors without leaving the Overview: one box that
 * takes a web address or a description of the business.
 *
 * Same engine as Store Setup (the shared discovery stream, progress and
 * picker), deliberately different on the page: a single line instead of a full
 * onboarding card, and the compact picker. Store Setup is where an operator sets
 * up properly; this is for checking fast.
 */
export function QuickCheck({
  openSlots,
  savedStoreLabel,
  initialSuggestions,
}: {
  /** Slots still open. At zero the check still works, but nothing can be added. */
  openSlots: number;
  /** Name or domain of the saved store profile, if one exists. */
  savedStoreLabel: string | null;
  initialSuggestions: CompetitorSuggestion[];
}) {
  const inputId = useId();
  const hintId = useId();
  const { state, start, stop, remove } = useDiscovery(initialSuggestions);
  const [value, setValue] = useState("");

  const kind = classifyStoreInput(value);
  const running = state.status === "running";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (kind === "empty" || running) return;
    start({ mode: "input", input: value });
  };

  const searchFromSavedStore = () => start({ mode: "profile" });

  return (
    <Panel className="p-5">
      <p className="eyebrow">Quick check</p>
      <h2 className="mt-1.5 text-xl font-bold tracking-tight text-ink">Find competitors worth watching</h2>

      <form onSubmit={submit} className="mt-3">
        <label htmlFor={inputId} className="sr-only">
          Your website address, or a description of your business
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <Input
            id={inputId}
            value={value}
            onChange={(event) => setValue(event.target.value)}
            maxLength={MAX_DESCRIPTION_CHARS}
            disabled={running}
            aria-describedby={hintId}
            placeholder="yourstore.com, or describe what you sell and to whom"
            className="flex-1"
          />
          <Button type="submit" variant="accent" disabled={kind === "empty" || running}>
            {running ? "Checking…" : "Check"}
          </Button>
        </div>

        {openSlots === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">
            Your competitor slots are all in use. You can still check who matches, but adding one needs a free slot.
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
                onClick={searchFromSavedStore}
                disabled={running}
                className={textLink}
              >
                Use my saved store ({savedStoreLabel})
              </button>
            </>
          ) : null}
        </p>
      </form>

      {running ? <DiscoveryProgress state={state} onStop={stop} className="mt-4" /> : null}

      {state.error ? <Notice className="mt-3">{state.error}</Notice> : null}

      <CompetitorPicker
        variant="compact"
        suggestions={state.suggestions}
        rejected={state.rejected}
        belowThreshold={state.belowThreshold}
        strongMatches={state.strongMatches}
        hasSearched={state.hasSearched && !running}
        openSlots={openSlots}
        onSearchAgain={running ? undefined : searchFromSavedStore}
        onResolved={(ids) => remove(ids)}
      />
    </Panel>
  );
}
