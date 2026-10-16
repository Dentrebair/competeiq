"use client";

import { useState } from "react";

import type { SuggestionResult } from "@/app/actions/onboarding";
import type { CompetitorSuggestion } from "@/lib/types/database";

/**
 * The state every discovery screen needs: what was found, what was set aside,
 * whether a search has happened, and whether one is running. Store Setup and
 * the Overview's quick check both use it, so the two screens can look entirely
 * different while behaving identically.
 *
 * `run` returns an error message, or null on success, and leaves error display
 * to the caller — each screen has its own other things that can fail first.
 */
export function useCompetitorDiscovery(initial: CompetitorSuggestion[] = []) {
  const [suggestions, setSuggestions] = useState<CompetitorSuggestion[]>(initial);
  const [rejected, setRejected] = useState<{ domain: string; reason: string }[]>([]);
  const [belowThreshold, setBelowThreshold] = useState(0);
  const [strongMatches, setStrongMatches] = useState<number | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [finding, setFinding] = useState(false);

  const run = async (action: () => Promise<SuggestionResult>): Promise<string | null> => {
    setFinding(true);
    try {
      const result = await action();
      setHasSearched(true);
      if (!result.ok) return result.error ?? "Could not find competitors.";
      setSuggestions(result.suggestions ?? []);
      setRejected(result.rejected ?? []);
      setBelowThreshold(result.belowThreshold ?? 0);
      setStrongMatches(result.strongMatches ?? null);
      return null;
    } catch (error) {
      setHasSearched(true);
      return error instanceof Error ? error.message : "Could not find competitors.";
    } finally {
      setFinding(false);
    }
  };

  const removeAdded = (ids: string[]) => setSuggestions((prev) => prev.filter((c) => !ids.includes(c.id)));

  return { suggestions, rejected, belowThreshold, strongMatches, hasSearched, finding, run, removeAdded };
}
