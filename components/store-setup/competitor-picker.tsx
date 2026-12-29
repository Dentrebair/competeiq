"use client";

import Link from "next/link";
import { useId, useMemo, useState, useTransition } from "react";

import { addSuggestedCompetitors, dismissSuggestion, type AddSuggestedResult } from "@/app/actions/onboarding";
import { ProductScopeFields } from "@/components/competitors/product-scope";
import { EMPTY_SCOPE_INPUT, checkScopeInput, scopeGap, type ScopeInput } from "@/lib/monitoring-scope";
import { capabilitiesFor } from "@/lib/competitor-capabilities";
import { MIN_MATCH_PCT } from "@/lib/competitor-match";
import { MIN_STRONG_MATCHES, SHOWN_SUGGESTIONS, STRONG_MATCH_PCT } from "@/lib/discovery-config";
import { formatPrice } from "@/lib/format";
import { SIGNAL_TYPE_LABELS, type SignalType } from "@/lib/signals";
import type { CompetitorSuggestion } from "@/lib/types/database";

/**
 * Pick which discovered competitors to monitor, and which products and signals for each.
 *
 * Ranked by match, highest first, and cut to `maxShown`: discovery gathers up
 * to eight, but the free tier has room for two, so two are shown and the rest
 * are said to exist rather than silently dropped. Below the match threshold a
 * store is not shown at all, but the count is.
 *
 * What each store can be monitored for comes from its own public feed (see
 * lib/competitor-capabilities.ts), so it is known before anything runs and
 * before any credits are spent. A signal is offered only when the store can
 * deliver it, never ticked by default on faith, and the signals nobody collects
 * yet are listed as coming soon so the set is never silently shortened.
 *
 * Two densities of the same behaviour: `full` for Store Setup, `compact` for the
 * Overview's quick check.
 */

export interface PickerProps {
  suggestions: CompetitorSuggestion[];
  rejected: { domain: string; reason: string }[];
  belowThreshold: number;
  /** How many reached the strong-match bar. Null when nothing was scored. */
  strongMatches?: number | null;
  /** Whether a search has run in this session. Distinguishes "nothing yet" from "nothing matched". */
  hasSearched: boolean;
  /** Free-tier slots still open. The selection cannot exceed this. */
  openSlots: number;
  /** How many to show. Defaults to the configured display count. */
  maxShown?: number;
  variant?: "full" | "compact";
  /** Leave out where searching again makes no sense, e.g. alternatives to one specific site. */
  onSearchAgain?: () => void;
  /** Replaces the default heading, for suggestions that are not "matches for your business". */
  heading?: string;
  /** Called when suggestions leave the list, added or dismissed, so the parent can drop them. */
  onResolved: (ids: string[], outcome: "added" | "dismissed") => void;
}

function matchTone(score: number | null): string {
  if (score === null) return "bg-surface-sunken text-ink-muted";
  if (score >= STRONG_MATCH_PCT) return "bg-sev-low-wash text-sev-low";
  if (score >= 55) return "bg-sev-medium-wash text-sev-medium";
  return "bg-surface-sunken text-ink-muted";
}

/** Not the product count: that is only known once a check has read the store. */
function evidenceBits(suggestion: CompetitorSuggestion): string[] {
  const evidence = suggestion.evidence ?? {};
  return [
    typeof evidence.price_min === "number" && typeof evidence.price_max === "number"
      ? `${formatPrice(evidence.price_min, evidence.currency ?? null)}–${formatPrice(
          evidence.price_max,
          evidence.currency ?? null,
        )}`
      : null,
  ].filter((bit): bit is string => Boolean(bit));
}

function defaultSignals(suggestion: CompetitorSuggestion): Set<SignalType> {
  return new Set(
    capabilitiesFor(suggestion.compat?.evidence)
      .filter((c) => c.available)
      .map((c) => c.signal),
  );
}

function MatchBadge({ score }: { score: number | null }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-1 text-sm font-semibold tabular-nums ${matchTone(score)}`}
    >
      {score === null ? "Not scored" : `${score}% match`}
    </span>
  );
}

function WhyMatch({ suggestion }: { suggestion: CompetitorSuggestion }) {
  const parts = suggestion.match_breakdown ?? [];
  if (parts.length === 0) {
    return (
      <p className="mt-2 text-sm text-ink-faint">
        This suggestion was made before matching existed, so it has no score.
      </p>
    );
  }
  return (
    <ul className="mt-3 space-y-2 rounded-lg bg-surface-sunken p-3">
      {parts.map((part) => (
        <li key={part.key} className="text-sm">
          <div className="flex items-center justify-between gap-3">
            <span className="font-medium text-ink">{part.label}</span>
            <span className="tabular-nums text-ink-muted">{Math.round(part.score * 100)}%</span>
          </div>
          <div aria-hidden className="mt-1 h-1 w-28 overflow-hidden rounded-full bg-border">
            <div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(part.score * 100)}%` }} />
          </div>
          <p className="mt-1 text-ink-faint">{part.note}</p>
        </li>
      ))}
    </ul>
  );
}

export function CompetitorPicker({
  suggestions,
  rejected,
  belowThreshold,
  strongMatches = null,
  hasSearched,
  openSlots,
  maxShown = SHOWN_SUGGESTIONS,
  variant = "full",
  onSearchAgain,
  heading,
  onResolved,
}: PickerProps) {
  const compact = variant === "compact";
  const groupId = useId();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [signals, setSignals] = useState<Record<string, Set<SignalType>>>({});
  const [scopes, setScopes] = useState<Record<string, ScopeInput>>({});
  const [whyOpen, setWhyOpen] = useState<string | null>(null);
  const [adding, startAdding] = useTransition();
  const [topError, setTopError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [added, setAdded] = useState<{ name: string; warning?: string }[]>([]);
  const [dismissingId, setDismissingId] = useState<string | null>(null);

  const ranked = useMemo(
    () => [...suggestions].sort((a, b) => (b.match_score ?? -1) - (a.match_score ?? -1)),
    [suggestions],
  );
  const shown = ranked.slice(0, maxShown);
  const hidden = ranked.length - shown.length;
  const byId = useMemo(() => new Map(shown.map((s) => [s.id, s])), [shown]);

  const atLimit = selected.size >= openSlots;
  const chosen = shown.filter((s) => selected.has(s.id));

  const signalsFor = (suggestion: CompetitorSuggestion) => signals[suggestion.id] ?? defaultSignals(suggestion);

  const scopeFor = (suggestion: CompetitorSuggestion) => scopes[suggestion.id] ?? EMPTY_SCOPE_INPUT;
  // Launches and removals can only be seen with the whole store. The tick is kept, so
  // switching to the whole store later turns it on, but it does not count until then.
  const gapFor = (s: CompetitorSuggestion, signal: SignalType) => {
    const { choice } = scopeFor(s);
    return choice === "" ? null : scopeGap(signal, choice === "whole_store" || choice === "specific" ? choice : "count");
  };
  const hasSignal = (s: CompetitorSuggestion) =>
    [...signalsFor(s)].some((signal) => !gapFor(s, signal));
  const missingSignals = chosen.filter((s) => !hasSignal(s));
  const scopesReady = chosen.every((s) => checkScopeInput(scopeFor(s), s.domain).ok);
  const canAdd = chosen.length > 0 && missingSignals.length === 0 && scopesReady && !adding;

  const toggle = (suggestion: CompetitorSuggestion) => {
    setTopError(null);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(suggestion.id)) next.delete(suggestion.id);
      else if (next.size < openSlots) next.add(suggestion.id);
      return next;
    });
  };

  const toggleSignal = (suggestion: CompetitorSuggestion, signal: SignalType) => {
    setSignals((prev) => {
      const current = new Set(prev[suggestion.id] ?? defaultSignals(suggestion));
      if (current.has(signal)) current.delete(signal);
      else current.add(signal);
      return { ...prev, [suggestion.id]: current };
    });
  };

  const submit = () =>
    startAdding(async () => {
      setTopError(null);
      setRowErrors({});

      const result = await addSuggestedCompetitors(
        chosen.map((s) => ({ id: s.id, signals: [...signalsFor(s)], products: scopeFor(s) })),
      );

      if (result.error && result.results.length === 0) {
        setTopError(result.error);
        return;
      }

      const succeeded: AddSuggestedResult[] = result.results.filter((r) => r.ok);
      const failed = result.results.filter((r) => !r.ok);

      setAdded((prev) => [
        ...prev,
        ...succeeded.map((r) => ({ name: byId.get(r.id)?.name ?? "Competitor", warning: r.warning })),
      ]);
      setRowErrors(Object.fromEntries(failed.map((r) => [r.id, r.error ?? "Could not add this competitor."])));
      setSelected(new Set(failed.map((r) => r.id)));

      if (succeeded.length) onResolved(succeeded.map((r) => r.id), "added");
    });

  const dismiss = async (suggestion: CompetitorSuggestion) => {
    setDismissingId(suggestion.id);
    setRowErrors((prev) => ({ ...prev, [suggestion.id]: "" }));
    try {
      const result = await dismissSuggestion(suggestion.id);
      if (!result.ok) {
        setRowErrors((prev) => ({ ...prev, [suggestion.id]: result.error ?? "Could not dismiss this suggestion." }));
        return;
      }
      setSelected((prev) => {
        const next = new Set(prev);
        next.delete(suggestion.id);
        return next;
      });
      onResolved([suggestion.id], "dismissed");
    } finally {
      setDismissingId(null);
    }
  };

  const gap = compact ? "mt-4" : "mt-12";

  if (suggestions.length === 0 && !hasSearched && added.length === 0) return null;

  const strongNote =
    strongMatches !== null && shown.length > 0 && strongMatches < MIN_STRONG_MATCHES
      ? `Only ${strongMatches} ${strongMatches === 1 ? "store" : "stores"} matched at ${STRONG_MATCH_PCT}% or more, so this includes the best of the rest.`
      : null;

  return (
    <section className={gap} aria-labelledby={`${groupId}-title`}>
      <div className={`${compact ? "mb-3" : "mb-5"} flex flex-wrap items-end justify-between gap-3`}>
        <div>
          <h2 id={`${groupId}-title`} className={compact ? "text-lg font-semibold text-ink" : "text-2xl font-bold text-ink"}>
            {shown.length > 0
              ? (heading ??
                `${shown.length} ${shown.length === 1 ? "competitor matches" : "competitors match"} your business`)
              : added.length > 0
                ? "Competitors added"
                : "No competitors to show"}
          </h2>
          {shown.length > 0 ? (
            <p className={`mt-1 ${compact ? "text-sm" : ""} text-ink-muted`}>
              {ranked.some((r) => r.match_score !== null) ? "Highest match first." : ""}
              {hidden > 0 ? ` Showing your top ${shown.length} of ${ranked.length}.` : ""}
            </p>
          ) : null}
        </div>
        {shown.length > 0 && openSlots > 0 ? (
          <span
            className="whitespace-nowrap rounded-full bg-surface-sunken px-3 py-1 text-sm font-medium tabular-nums text-ink-muted"
            role="status"
          >
            {selected.size} of {openSlots} selected
          </span>
        ) : null}
      </div>

      {strongNote ? <p className="mb-3 text-sm text-ink-faint">{strongNote}</p> : null}

      {added.length > 0 ? (
        <div role="status" className="mb-4 rounded-xl border border-sev-low bg-sev-low-wash px-4 py-3 text-base text-sev-low">
          <p className="font-medium">Added {added.map((a) => a.name).join(", ")}.</p>
          <p className="mt-1 text-sm">
            {added.every((a) => a.warning) ? "See it on" : "The first check is starting. Follow it on"}{" "}
            <Link href="/competitors" className="font-medium underline underline-offset-2">
              Competitors
            </Link>
            .
          </p>
          {added.some((a) => a.warning) ? (
            <p className="mt-1 text-sm text-sev-medium">{added.find((a) => a.warning)?.warning}</p>
          ) : null}
        </div>
      ) : null}

      {openSlots === 0 ? (
        <p role="status" className="mb-4 rounded-xl border border-border bg-surface-sunken px-4 py-3 text-base text-ink-muted">
          You have reached your limit of competitors. Remove one on the{" "}
          <Link href="/competitors" className="font-medium text-accent underline underline-offset-2">
            Competitors
          </Link>{" "}
          page to add another.
        </p>
      ) : null}

      {topError ? (
        <p role="alert" className="mb-4 rounded-xl border border-sev-critical bg-sev-critical-wash px-4 py-3 text-base text-sev-critical">
          {topError}
        </p>
      ) : null}

      {shown.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border-strong bg-surface p-5">
          <p className="text-base text-ink">
            {added.length > 0
              ? "Every competitor you chose has been added. Search again to find more."
              : hasSearched
                ? "No store matched well enough, or could be monitored."
                : "There are no open suggestions."}
          </p>
          <p className="mt-1 text-sm text-ink-muted">
            Only Shopify stores with a public catalogue can be monitored right now. You can search again, or add a
            competitor you already know by its URL.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            {onSearchAgain ? (
              <button
                type="button"
                onClick={onSearchAgain}
                className="rounded-lg bg-accent px-4 py-2.5 text-base font-semibold text-accent-contrast transition-colors hover:bg-accent-hover"
              >
                Search again
              </button>
            ) : null}
            <Link href="/competitors" className="text-base font-medium text-accent underline-offset-4 hover:underline">
              Add a competitor by URL
            </Link>
          </div>
        </div>
      ) : (
        <ul className={`grid ${compact ? "gap-2" : "gap-3"}`}>
          {shown.map((suggestion) => {
            const isSelected = selected.has(suggestion.id);
            const disabled = !isSelected && (atLimit || openSlots === 0);
            const bits = evidenceBits(suggestion);
            const warning = suggestion.compat?.status === "warning" ? suggestion.compat.reasons?.[0] : null;
            const open = whyOpen === suggestion.id;
            const inputId = `${groupId}-${suggestion.id}`;

            return (
              <li
                key={suggestion.id}
                className={`rounded-xl border bg-surface ${compact ? "p-3" : "p-4"} transition-colors ${
                  isSelected ? "border-accent bg-accent-wash/40" : "border-border"
                } ${disabled ? "opacity-60" : ""}`}
              >
                <div className="flex items-start gap-3">
                  <input
                    id={inputId}
                    type="checkbox"
                    checked={isSelected}
                    disabled={disabled}
                    onChange={() => toggle(suggestion)}
                    className="mt-1 size-5 shrink-0 cursor-pointer appearance-none rounded-md border-2 border-ink-muted bg-surface transition-colors checked:border-accent checked:bg-accent checked:bg-[url('data:image/svg+xml;utf8,<svg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2016%2016%22%20fill=%22none%22%20stroke=%22white%22%20stroke-width=%222.2%22%20stroke-linecap=%22round%22%20stroke-linejoin=%22round%22><path%20d=%22m3.5%208.5%203%203%206-6.5%22/></svg>')] checked:bg-center checked:bg-no-repeat disabled:cursor-not-allowed disabled:opacity-60"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-3">
                      <label htmlFor={inputId} className="min-w-0 cursor-pointer">
                        <span className={`block truncate font-semibold text-ink ${compact ? "text-base" : "text-lg"}`}>
                          {suggestion.name}
                        </span>
                        <span className="block truncate text-sm text-ink-faint">{suggestion.domain}</span>
                      </label>
                      <MatchBadge score={suggestion.match_score} />
                    </div>

                    {bits.length ? <p className="mt-1.5 text-sm text-ink-muted">{bits.join(" · ")}</p> : null}
                    {!compact && suggestion.rationale ? (
                      <p className="mt-2 text-base leading-relaxed text-ink-muted">{suggestion.rationale}</p>
                    ) : null}

                    {warning ? (
                      <p className="mt-2 text-sm text-sev-medium">
                        <span className="font-medium">Heads up:</span> {warning}
                      </p>
                    ) : null}

                    <div className="mt-2 flex flex-wrap items-center gap-4">
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setWhyOpen(open ? null : suggestion.id)}
                        className="text-sm font-medium text-accent underline-offset-4 hover:underline"
                      >
                        {open ? "Hide why" : suggestion.match_score === null ? "About this score" : `Why ${suggestion.match_score}%?`}
                      </button>
                      <a
                        href={suggestion.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline"
                      >
                        Visit store
                      </a>
                      <button
                        type="button"
                        disabled={dismissingId === suggestion.id || adding}
                        onClick={() => void dismiss(suggestion)}
                        className="text-sm text-ink-muted underline-offset-4 hover:text-ink hover:underline disabled:opacity-50"
                      >
                        {dismissingId === suggestion.id ? "Removing…" : "Not a competitor"}
                      </button>
                    </div>

                    {open ? (
                      <>
                        {compact && suggestion.rationale ? (
                          <p className="mt-3 text-sm text-ink-muted">{suggestion.rationale}</p>
                        ) : null}
                        <WhyMatch suggestion={suggestion} />
                      </>
                    ) : null}

                    {rowErrors[suggestion.id] ? (
                      <p role="alert" className="mt-2 text-base text-sev-critical">
                        {rowErrors[suggestion.id]}
                      </p>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {chosen.length > 0 ? (
        <div className={`mt-5 rounded-xl border border-border bg-surface ${compact ? "p-4" : "p-5"}`}>
          <h3 className="text-base font-semibold text-ink">What should we monitor?</h3>
          <p className="mt-1 text-sm text-ink-muted">
            Choose how many products to check and which signals to watch. The first check starts when you add the
            competitor, and you can change both later.
          </p>

          <div className="mt-4 grid gap-5">
            {chosen.map((suggestion) => {
              const capabilities = capabilitiesFor(suggestion.compat?.evidence).map((c) => {
                const gap = gapFor(suggestion, c.signal);
                return gap ? { ...c, available: false, note: gap } : c;
              });
              const live = capabilities.filter((c) => !c.comingSoon);
              const soon = capabilities.filter((c) => c.comingSoon);
              const picked = signalsFor(suggestion);
              const scope = scopeFor(suggestion);
              const scopeCheck = checkScopeInput(scope, suggestion.domain);
              // Not while the field is still empty: that is unfinished, not a mistake.
              const typed = scope.choice === "custom" ? scope.custom : scope.choice === "specific" ? scope.links : "";
              return (
                <fieldset key={suggestion.id} className="min-w-0">
                  <legend className="text-base font-semibold text-ink">{suggestion.name}</legend>
                  <div className="mt-2">
                    <ProductScopeFields
                      value={scope}
                      disabled={adding}
                      onChange={(next) => setScopes((prev) => ({ ...prev, [suggestion.id]: next }))}
                    />
                    {typed.trim() && !scopeCheck.ok ? (
                      <p role="alert" className="mt-2 text-sm text-sev-critical">
                        {scopeCheck.error}
                      </p>
                    ) : null}
                  </div>
                  <div className={compact ? "mt-3 flex flex-wrap gap-2" : "mt-3 grid gap-2"}>
                    {live.map((capability) => {
                      const id = `${groupId}-${suggestion.id}-${capability.signal}`;
                      return (
                        <label
                          key={capability.signal}
                          htmlFor={id}
                          title={capability.note}
                          className={`flex items-start gap-3 rounded-lg border border-border ${
                            compact ? "items-center px-3 py-1.5" : "px-3 py-2.5"
                          } ${capability.available ? "cursor-pointer hover:bg-surface-sunken" : "opacity-60"}`}
                        >
                          <input
                            id={id}
                            type="checkbox"
                            className="mt-0.5 size-4 shrink-0 accent-accent"
                            disabled={!capability.available}
                            checked={capability.available && picked.has(capability.signal)}
                            onChange={() => toggleSignal(suggestion, capability.signal)}
                          />
                          <span className="min-w-0">
                            <span className="block text-base font-medium text-ink">
                              {SIGNAL_TYPE_LABELS[capability.signal]}
                            </span>
                            {compact ? null : <span className="block text-sm text-ink-faint">{capability.note}</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  {compact ? (
                    <ul className="mt-2 space-y-0.5 text-sm text-ink-faint">
                      {live
                        .filter((c) => picked.has(c.signal) || !c.available)
                        .map((c) => (
                          <li key={c.signal}>
                            <span className="font-medium text-ink-muted">{SIGNAL_TYPE_LABELS[c.signal]}:</span> {c.note}
                          </li>
                        ))}
                    </ul>
                  ) : null}
                  {soon.length > 0 ? (
                    <p className="mt-2 text-sm text-ink-faint">
                      Coming soon: {soon.map((c) => SIGNAL_TYPE_LABELS[c.signal]).join(", ")}.
                    </p>
                  ) : null}
                  {!hasSignal(suggestion) ? (
                    <p role="alert" className="mt-2 text-sm text-sev-critical">
                      Choose at least one signal for {suggestion.name}.
                    </p>
                  ) : null}
                </fieldset>
              );
            })}
          </div>

          <button
            type="button"
            onClick={submit}
            disabled={!canAdd}
            className="mt-5 w-full rounded-lg bg-accent px-4 py-3 text-base font-semibold text-accent-contrast transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-60"
          >
            {adding ? "Adding…" : `Add ${chosen.length} ${chosen.length === 1 ? "competitor" : "competitors"}`}
          </button>
        </div>
      ) : null}

      {belowThreshold > 0 || rejected.length > 0 ? (
        <div className="mt-5 space-y-3 text-sm text-ink-faint">
          {belowThreshold > 0 ? (
            <p>
              {belowThreshold} more {belowThreshold === 1 ? "store was" : "stores were"} below a {MIN_MATCH_PCT}% match and
              {belowThreshold === 1 ? " isn't" : " aren't"} shown.
            </p>
          ) : null}
          {rejected.length > 0 ? (
            <details>
              <summary className="cursor-pointer font-medium text-ink-muted">
                Why were {rejected.length} other {rejected.length === 1 ? "store" : "stores"} left out?
              </summary>
              <ul className="mt-2 space-y-1">
                {rejected.map((r) => (
                  <li key={r.domain}>
                    <span className="font-medium text-ink-muted">{r.domain}</span>: {r.reason}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </div>
      ) : null}

      {shown.length > 0 && onSearchAgain ? (
        <button
          type="button"
          onClick={onSearchAgain}
          className="mt-5 text-sm font-medium text-ink-muted underline-offset-4 hover:text-ink hover:underline"
        >
          Search for more competitors
        </button>
      ) : null}
    </section>
  );
}
