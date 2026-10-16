"use client";

import { useEffect, useState } from "react";

import type { DiscoveryState } from "@/components/discovery/use-discovery";

/**
 * What the operator sees while competitors are being found (one to three minutes):
 * a ring that fills as real work completes, what it is doing right now, a live log
 * of what it has found, and a way to stop with what is already in hand.
 *
 * The ring is work completed (weighted by how long each stage really takes), not a
 * timer; the log is the searches it ran and each store it checked. A small arc keeps
 * turning while a long stage is in flight so it never looks stalled.
 */

const RING = 56;
const STROKE = 6;
const RADIUS = (RING - STROKE) / 2;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
const VISIBLE_LINES = 6;

export function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

function useElapsedSeconds(startedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [startedAt]);
  return startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000));
}

function Ring({ percent }: { percent: number }) {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  return (
    <div className="relative size-14 shrink-0" role="img" aria-label={`${clamped}% complete`}>
      <svg viewBox={`0 0 ${RING} ${RING}`} className="size-14 -rotate-90">
        <circle cx={RING / 2} cy={RING / 2} r={RADIUS} fill="none" strokeWidth={STROKE} className="stroke-border" />
        <circle
          cx={RING / 2}
          cy={RING / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={STROKE}
          strokeLinecap="round"
          className="stroke-accent transition-[stroke-dashoffset] duration-700 ease-out"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - clamped / 100)}
        />
      </svg>
      <svg
        viewBox={`0 0 ${RING} ${RING}`}
        aria-hidden
        className="absolute inset-0 size-14 motion-safe:animate-spin motion-reduce:hidden [animation-duration:2.4s]"
      >
        <circle
          cx={RING / 2}
          cy={RING / 2}
          r={RADIUS}
          fill="none"
          strokeWidth={2}
          strokeLinecap="round"
          className="stroke-accent/40"
          strokeDasharray={`${CIRCUMFERENCE * 0.12} ${CIRCUMFERENCE}`}
        />
      </svg>
      <span className="absolute inset-0 grid place-items-center text-sm font-semibold tabular-nums text-ink">{clamped}%</span>
    </div>
  );
}

function Mark({ tone }: { tone: "info" | "ok" | "skip" }) {
  if (tone === "ok") {
    return (
      <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 size-3.5 shrink-0 text-sev-low" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d="m3.5 8.5 3 3 6-6.5" />
      </svg>
    );
  }
  if (tone === "skip") {
    return (
      <svg aria-hidden viewBox="0 0 16 16" className="mt-0.5 size-3.5 shrink-0 text-ink-faint" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <path d="M4 8h8" />
      </svg>
    );
  }
  return <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-ink-faint" />;
}

export function DiscoveryProgress({
  state,
  onStop,
  className = "",
}: {
  state: Pick<DiscoveryState, "percent" | "label" | "round" | "rounds" | "activity" | "startedAt" | "suggestions">;
  onStop: () => void;
  className?: string;
}) {
  const elapsed = useElapsedSeconds(state.startedAt);
  const lines = state.activity.slice(-VISIBLE_LINES);
  const offset = state.activity.length - lines.length;
  const hasResults = state.suggestions.length > 0;

  return (
    <div role="status" aria-live="polite" className={`rounded-xl border border-border bg-surface p-4 ${className}`}>
      <div className="flex items-start gap-4">
        <Ring percent={state.percent} />

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3">
            <p className="text-base font-semibold text-ink">{state.label || "Starting"}</p>
            <span className="text-sm tabular-nums text-ink-muted">{formatElapsed(elapsed)}</span>
          </div>

          {state.round !== null && state.rounds !== null && state.rounds > 1 ? (
            <p className="text-sm text-ink-muted">
              Round {state.round} of up to {state.rounds}
            </p>
          ) : null}

          {lines.length > 0 ? (
            <ul className="mt-2 space-y-1 text-sm">
              {lines.map((line, index) => (
                <li
                  key={offset + index}
                  className={`flex items-start gap-2 ${index === lines.length - 1 ? "text-ink" : "text-ink-muted"}`}
                >
                  <Mark tone={line.tone} />
                  <span className="min-w-0 break-words">{line.text}</span>
                </li>
              ))}
            </ul>
          ) : null}

          <p className="mt-3 text-sm text-ink-faint">
            {hasResults
              ? "The first matches are below and it is still looking for stronger ones."
              : "Usually one to three minutes. The first matches appear as soon as the first round finishes."}
          </p>

          <button
            type="button"
            onClick={onStop}
            className="mt-2 text-sm font-medium text-ink-muted underline-offset-4 hover:text-ink hover:underline"
          >
            {hasResults ? "Stop here and keep these" : "Cancel"}
          </button>
        </div>
      </div>
    </div>
  );
}
