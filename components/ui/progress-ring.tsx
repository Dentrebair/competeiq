import type { ReactNode } from "react";

import { progressColor } from "@/lib/progress-color";

/**
 * The app's progress library. Anything that takes a while uses these two, so
 * every wait looks and behaves the same:
 *
 * - `ProgressRing`: the ring alone, with the percent inside. Light red at the
 *   start, through yellow and orange, to grass green at 100%.
 * - `ProgressPanel`: a ring with a title, a line of detail, optional extra
 *   content, and a Stop button. The box to show while work runs.
 *
 * To finish properly, set the percent to 100 and keep showing it for
 * `COMPLETE_HOLD_MS` (lib/progress-color.ts) before swapping in the result.
 */

export function ProgressRing({
  percent,
  size = 56,
  spinning = false,
  color,
  label,
}: {
  percent: number;
  size?: number;
  /** A small arc turns while work is in flight, so a long stage never looks stalled. */
  spinning?: boolean;
  /** Overrides the ramp for a finished state. */
  color?: string;
  label?: string;
}) {
  const clamped = Math.min(100, Math.max(0, Math.round(percent)));
  const stroke = Math.max(4, Math.round(size / 9));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const tint = color ?? progressColor(clamped);
  const center = size / 2;
  // Nothing is turning once it is complete.
  const turning = spinning && clamped < 100;

  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="progressbar"
      aria-valuenow={clamped}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label ?? `${clamped}% complete`}
    >
      <svg viewBox={`0 0 ${size} ${size}`} width={size} height={size} className="-rotate-90">
        <circle cx={center} cy={center} r={radius} fill="none" strokeWidth={stroke} className="stroke-border" />
        <circle
          cx={center}
          cy={center}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          className="transition-[stroke-dashoffset,stroke] duration-500 ease-out"
          style={{ stroke: tint }}
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped / 100)}
        />
      </svg>
      {turning ? (
        <svg
          viewBox={`0 0 ${size} ${size}`}
          width={size}
          height={size}
          aria-hidden
          className="absolute inset-0 motion-safe:animate-spin motion-reduce:hidden [animation-duration:2.4s]"
        >
          <circle
            cx={center}
            cy={center}
            r={radius}
            fill="none"
            strokeWidth={2}
            strokeLinecap="round"
            style={{ stroke: tint, opacity: 0.5 }}
            strokeDasharray={`${circumference * 0.12} ${circumference}`}
          />
        </svg>
      ) : null}
      <span
        className="absolute inset-0 grid place-items-center font-semibold tabular-nums text-ink"
        style={{ fontSize: Math.max(9, Math.round(size * 0.25)) }}
      >
        {clamped}%
      </span>
    </div>
  );
}

export function ProgressPanel({
  percent,
  title,
  detail,
  onStop,
  stopLabel = "Stop",
  trailing,
  children,
  className = "",
}: {
  percent: number;
  title: string;
  detail?: string;
  onStop?: () => void;
  stopLabel?: string;
  /** Right-aligned beside the title, e.g. an elapsed clock. */
  trailing?: ReactNode;
  /** Extra content under the detail line, e.g. a live log. */
  children?: ReactNode;
  className?: string;
}) {
  const complete = Math.round(percent) >= 100;
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex items-start gap-4 rounded-xl border border-border bg-surface p-4 ${className}`}
    >
      <ProgressRing percent={percent} spinning label={`${title}, ${Math.round(percent)}%`} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3">
          <p className="text-base font-semibold text-ink">{title}</p>
          {trailing}
        </div>
        {detail ? <p className="line-clamp-2 text-sm text-ink-muted">{detail}</p> : null}
        {children}
      </div>
      {onStop && !complete ? (
        <button
          type="button"
          onClick={onStop}
          className="shrink-0 rounded-lg border border-border px-3 py-1.5 text-sm font-medium text-ink-muted transition-colors hover:border-border-strong hover:text-ink"
        >
          {stopLabel}
        </button>
      ) : null}
    </div>
  );
}
