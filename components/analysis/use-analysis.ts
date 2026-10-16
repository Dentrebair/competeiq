"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { AnalysisFrame } from "@/lib/analysis";
import { readNdjson } from "@/lib/ndjson";
import { holdAtComplete } from "@/lib/progress-color";
import type { AlertAnalysis } from "@/lib/types/database";

/**
 * Run the deeper analysis for one alert and report how far along it is.
 *
 * Reads the stream from /api/analysis: the reasoning steps arrive by title as the
 * model reaches them, so progress shown is progress made. Replaces three copies of
 * the same "pending / error / generate" logic (briefing, alerts, intelligence).
 *
 * Leaving the page aborts the request, which stops the upstream spend.
 */

export interface AnalysisRun {
  status: "idle" | "running";
  /** The reasoning steps reached so far, in order. */
  phases: string[];
  /** The analysis is saved and the ring is resting at 100% before the result replaces it. */
  completing: boolean;
  /** The reasoning is finished and the answer is being written. */
  writing: boolean;
  /** When this run began, for the elapsed clock. */
  startedAt: number | null;
  error: string | null;
  start: () => void;
  /** Stop the analysis. Nothing is saved, and the model stops being paid for. */
  stop: () => void;
}

export function useAnalysis(alertId: number, onAnalysed: (analysis: AlertAnalysis) => void): AnalysisRun {
  const [status, setStatus] = useState<"idle" | "running">("idle");
  const [phases, setPhases] = useState<string[]>([]);
  const [writing, setWriting] = useState(false);
  const [completing, setCompleting] = useState(false);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const controller = useRef<AbortController | null>(null);
  const running = useRef(false);
  const onDone = useRef(onAnalysed);
  useEffect(() => {
    onDone.current = onAnalysed;
  }, [onAnalysed]);

  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback(() => {
    if (running.current) return;
    running.current = true;

    const abort = new AbortController();
    controller.current = abort;
    setStatus("running");
    setPhases([]);
    setWriting(false);
    setCompleting(false);
    setError(null);
    setStartedAt(Date.now());

    void (async () => {
      let finished = false;
      try {
        const response = await fetch("/api/analysis", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ alertId }),
          signal: abort.signal,
        });

        if (!response.ok || !response.body) {
          const detail = await response.json().catch(() => null);
          throw new Error(detail?.error ?? `The analysis failed (${response.status}).`);
        }

        for await (const raw of readNdjson(response.body)) {
          const frame = raw as unknown as AnalysisFrame;
          if (frame.type === "phase") {
            setPhases((prev) => (prev.at(-1) === frame.title ? prev : [...prev, frame.title]));
          } else if (frame.type === "writing") {
            setWriting(true);
          } else if (frame.type === "done") {
            finished = true;
            // Show it complete, then hand over: the ring reaching 100% is the cue that it worked.
            setCompleting(true);
            await holdAtComplete();
            if (abort.signal.aborted) return;
            onDone.current(frame.analysis as AlertAnalysis);
          } else if (frame.type === "error") {
            finished = true;
            setError(frame.message);
          }
        }

        // A stream that closed without saying how it went is a failure, not a success.
        if (!finished) setError("The analysis ended unexpectedly. Try again.");
      } catch (caught) {
        if (abort.signal.aborted) return;
        setError(caught instanceof Error ? caught.message : "The analysis failed.");
      } finally {
        running.current = false;
        if (!abort.signal.aborted) setStatus("idle");
      }
    })();
  }, [alertId]);

  const stop = useCallback(() => {
    if (!running.current) return;
    controller.current?.abort();
    running.current = false;
    setStatus("idle");
    setPhases([]);
    setWriting(false);
    setCompleting(false);
  }, []);

  return { status, phases, writing, completing, startedAt, error, start, stop };
}
