import { progressColor } from "@/lib/progress-color";

/**
 * "Business impact 72%": how much this change matters to the operator's own
 * business, as judged by the model against the context saved in Store Setup.
 *
 * Nothing renders for an alert that was not scored (older alerts, a failed model
 * call, or no business context saved). A missing score is not a low one.
 *
 * Coloured on the same ramp as progress, but reversed in meaning: this is how
 * much it matters, not how far along something is, so the dot is just a cue.
 */
export function BusinessImpact({ score, className = "" }: { score: number | null | undefined; className?: string }) {
  if (score === null || score === undefined || !Number.isFinite(score)) return null;
  const percent = Math.min(100, Math.max(0, Math.round(score)));

  return (
    <span
      title="This score is based on your current business context"
      className={`inline-flex items-center gap-2 rounded-full border border-border bg-surface-sunken px-3 py-1 text-sm font-medium text-ink-muted ${className}`}
    >
      <span aria-hidden className="size-2 rounded-full" style={{ background: progressColor(100 - percent) }} />
      <span>
        Business impact <span className="tabular font-semibold text-ink">{percent}%</span>
      </span>
    </span>
  );
}
