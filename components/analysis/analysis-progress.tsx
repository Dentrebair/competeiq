"use client";

import { useEffect, useState } from "react";

import type { AnalysisRun } from "@/components/analysis/use-analysis";
import { ProgressRing } from "@/components/ui/progress-ring";

/**
 * What the operator sees while the deeper analysis runs (30 to 40 seconds): the
 * app's progress ring, one line saying what it is on, and a way to stop.
 *
 * The model cannot say how far along it is, so the percent is an estimate: it
 * eases towards 90 over the time these usually take, and jumps forward when the
 * model's own reasoning steps arrive and when it starts writing. It never reaches
 * 100 here; the box simply gives way to the result.
 */

const TYPICAL_SECONDS = 25;
const MAX_ESTIMATE = 95;

export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Estimated percent complete: time-based, never behind what the model has reported. */
export function analysisPercent(elapsedSeconds: number, steps: number, writing: boolean): number {
  const byTime = 90 * (1 - Math.exp(-Math.max(0, elapsedSeconds) / TYPICAL_SECONDS));
  const byStep = Math.min(70, steps * 14);
  const floor = writing ? 85 : byStep;
  return Math.min(MAX_ESTIMATE, Math.max(1, Math.round(Math.max(byTime, floor))));
}

/** Whole seconds since `startedAt`, ticking once a second while it is set. */
function useElapsedSeconds(startedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [startedAt]);
  return startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
}

export function AnalysisProgress({
  run,
  label = "Working out your options",
  className = "",
}: {
  run: Pick<AnalysisRun, "phases" | "writing" | "startedAt" | "stop">;
  label?: string;
  className?: string;
}) {
  const elapsed = useElapsedSeconds(run.startedAt);
  const percent = analysisPercent(elapsed, run.phases.length, run.writing);
  const doing = run.writing ? "Writing the options" : (run.phases.at(-1) ?? "Getting started");

  return (
    <div role="status" aria-live="polite" className={`flex items-center gap-4 rounded-xl border border-border bg-surface p-4 ${className}`}>
      <ProgressRing percent={percent} spinning label={`${label}, about ${percent}% done`} />
      <div className="min-w-0 flex-1">
        <p className="text-base font-semibold text-ink">{label}</p>
        <p className="truncate text-sm text-ink-muted">{doing}</p>
      </div>
      <button
        type="button"
        onClick={run.stop}
        className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-ink-muted transition-colors hover:border-border-strong hover:text-ink"
      >
        Stop
      </button>
    </div>
  );
}
