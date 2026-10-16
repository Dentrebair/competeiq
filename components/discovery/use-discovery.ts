"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { DiscoveryFrame, DiscoveryRequest, DiscoveryStage } from "@/lib/discovery-frames";
import { readNdjson } from "@/lib/ndjson";
import { holdAtComplete } from "@/lib/progress-color";
import type { CompetitorSuggestion } from "@/lib/types/database";

/**
 * Find competitors and report what is happening as it happens.
 *
 * Reads the stream from /api/discovery. Progress, the live log and the first
 * results all arrive while it is still working, and stopping keeps everything
 * found so far (it is already saved). Shared by Store Setup, the Overview's quick
 * check and the Competitors page's alternatives.
 */

export interface ActivityLine {
  text: string;
  tone: "info" | "ok" | "skip";
}

export interface DiscoveryState {
  status: "idle" | "running";
  percent: number;
  stage: DiscoveryStage | null;
  label: string;
  round: number | null;
  rounds: number | null;
  activity: ActivityLine[];
  startedAt: number | null;

  suggestions: CompetitorSuggestion[];
  rejected: { domain: string; reason: string }[];
  belowThreshold: number;
  strongMatches: number | null;
  hasSearched: boolean;
  stopped: boolean;
  error: string | null;
}

const MAX_ACTIVITY = 40;

const IDLE: Omit<DiscoveryState, "suggestions"> = {
  status: "idle",
  percent: 0,
  stage: null,
  label: "",
  round: null,
  rounds: null,
  activity: [],
  startedAt: null,
  rejected: [],
  belowThreshold: 0,
  strongMatches: null,
  hasSearched: false,
  stopped: false,
  error: null,
};

export function useDiscovery(initial: CompetitorSuggestion[] = []) {
  const [state, setState] = useState<DiscoveryState>({ ...IDLE, suggestions: initial });
  const controller = useRef<AbortController | null>(null);
  const running = useRef(false);

  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback((request: DiscoveryRequest) => {
    if (running.current) return;
    running.current = true;

    const abort = new AbortController();
    controller.current = abort;

    setState((prev) => ({
      ...IDLE,
      suggestions: prev.suggestions,
      status: "running",
      label: "Starting",
      startedAt: Date.now(),
    }));

    void (async () => {
      let finished = false;
      try {
        const response = await fetch("/api/discovery", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(request),
          signal: abort.signal,
        });

        if (!response.ok || !response.body) {
          const detail = await response.json().catch(() => null);
          throw new Error(detail?.error ?? `The search failed (${response.status}).`);
        }

        for await (const raw of readNdjson(response.body)) {
          const frame = raw as unknown as DiscoveryFrame;

          if (frame.type === "progress") {
            setState((prev) => ({
              ...prev,
              percent: Math.max(prev.percent, frame.percent),
              stage: frame.stage,
              label: frame.label,
              round: frame.round ?? prev.round,
              rounds: frame.rounds ?? prev.rounds,
            }));
          } else if (frame.type === "activity") {
            setState((prev) => ({
              ...prev,
              activity: [...prev.activity, { text: frame.text, tone: frame.tone }].slice(-MAX_ACTIVITY),
            }));
          } else if (frame.type === "results") {
            if (frame.final) finished = true;
            setState((prev) => ({
              ...prev,
              suggestions: frame.suggestions,
              rejected: frame.rejected,
              belowThreshold: frame.belowThreshold,
              strongMatches: frame.strongMatches,
              hasSearched: frame.final ? true : prev.hasSearched,
            }));
          } else if (frame.type === "error") {
            finished = true;
            setState((prev) => ({ ...prev, error: frame.message, hasSearched: true }));
          }
        }

        if (!finished) {
          setState((prev) => ({
            ...prev,
            error: "The search ended unexpectedly. What was found so far is shown.",
            hasSearched: true,
          }));
        }
      } catch (caught) {
        if (abort.signal.aborted) return;
        setState((prev) => ({
          ...prev,
          error: caught instanceof Error ? caught.message : "The search failed.",
          hasSearched: true,
        }));
      } finally {
        running.current = false;
        if (!abort.signal.aborted) {
          let failed = false;
          setState((prev) => {
            failed = prev.error !== null;
            return failed || !finished ? prev : { ...prev, percent: 100 };
          });
          // A search that finished rests at 100% for a moment before the progress gives way to the results.
          if (finished && !failed) await holdAtComplete();
          if (!abort.signal.aborted) setState((prev) => ({ ...prev, status: "idle" }));
        }
      }
    })();
  }, []);

  /** Stop looking. What has been found is already saved, and stays. */
  const stop = useCallback(() => {
    if (!running.current) return;
    controller.current?.abort();
    running.current = false;
    setState((prev) => ({ ...prev, status: "idle", stopped: true, hasSearched: true }));
  }, []);

  const remove = useCallback((ids: string[]) => {
    setState((prev) => ({ ...prev, suggestions: prev.suggestions.filter((s) => !ids.includes(s.id)) }));
  }, []);

  return { state, start, stop, remove };
}
