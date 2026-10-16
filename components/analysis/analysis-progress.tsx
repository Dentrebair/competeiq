"use client";

import { useEffect, useState } from "react";

import type { AnalysisRun } from "@/components/analysis/use-analysis";

/**
 * What the operator sees while the deeper analysis runs, which is 30 to 40
 * seconds: a clock, a bar that moves (it cannot know how far along it is, so it
 * does not pretend to), and the steps the model's reasoning has actually reached.
 *
 * The steps are the model's own titles for them, streamed as they happen, not a
 * scripted sequence on a timer. Before the first one arrives (about six seconds
 * in) the only honest thing to say is that it has started.
 */

const USUALLY = "Usually 30 to 40 seconds. You can keep reading; the options appear here when they are ready.";
const SLOW = "This is taking longer than usual, but it is still working. You can leave it running.";
const SLOW_AFTER_SECONDS = 75;
const VISIBLE_STEPS = 4;

function Spinner() {
  return (
    <span
      aria-hidden
      className="inline-block size-3.5 shrink-0 rounded-full border-[1.5px] border-accent border-t-transparent motion-safe:animate-spin"
    />
  );
}

function Check() {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 shrink-0 text-sev-low" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3.5 8.5 3 3 6-6.5" />
    </svg>
  );
}

export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Whole seconds since `startedAt`, ticking once a second while it is set. */
function useElapsedSeconds(startedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    const tick = () => setNow(Date.now());
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startedAt]);
  return startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
}

export function AnalysisProgress({
  run,
  label = "Analysing this move",
  className = "",
}: {
  run: Pick<AnalysisRun, "phases" | "writing" | "startedAt" | "stop">;
  label?: string;
  className?: string;
}) {
  const elapsed = useElapsedSeconds(run.startedAt);

  // The steps to list, oldest first. Each earlier one is finished; the last is
  // current unless the answer is already being written.
  const steps = [...run.phases.slice(-VISIBLE_STEPS)];
  if (run.writing) steps.push("Writing the options");
  if (steps.length === 0) steps.push("Starting the analysis");

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={`${label}. ${formatElapsed(elapsed)} elapsed.`}
      className={`rounded-xl border border-border bg-surface p-4 ${className}`}
    >
      <div className="flex items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-base font-semibold text-ink">
          <Spinner />
          {label}
        </p>
        <span className="tabular text-sm text-ink-muted">{formatElapsed(elapsed)}</span>
      </div>

      <div aria-hidden className="mt-3 h-1.5 overflow-hidden rounded-full bg-border">
        <div className="h-full w-1/3 rounded-full bg-accent motion-safe:animate-indeterminate motion-reduce:w-full motion-reduce:opacity-40" />
      </div>

      <ol className="mt-3 space-y-1.5 text-sm">
        {steps.map((step, index) => {
          const current = index === steps.length - 1;
          return (
            <li key={`${index}-${step}`} className={`flex items-center gap-2 ${current ? "text-ink" : "text-ink-muted"}`}>
              {current ? <Spinner /> : <Check />}
              <span className="min-w-0 truncate">{step}</span>
            </li>
          );
        })}
      </ol>

      <p className="mt-3 text-sm text-ink-faint">{elapsed >= SLOW_AFTER_SECONDS ? SLOW : USUALLY}</p>

      <button
        type="button"
        onClick={run.stop}
        className="mt-2 text-sm font-medium text-ink-muted underline-offset-4 hover:text-ink hover:underline"
      >
        Stop
      </button>
    </div>
  );
}
