import { adBadge } from "@/lib/alert-events";
import type { Alert } from "@/lib/types/database";

const TONE = {
  alert: "bg-sev-high-wash text-sev-high",
  calm: "bg-sev-low-wash text-sev-low",
  // Outlined, not coloured in: "we don't know" is neither good news nor bad.
  unknown: "border border-dashed border-border-strong text-ink-muted",
};

/** Whether a competitor is advertising what changed. Nothing when ads were never looked at. */
export function AdBadge({ alert, className = "" }: { alert: Pick<Alert, "facts">; className?: string }) {
  const badge = adBadge(alert.facts);
  return badge ? (
    <span className={`inline-flex shrink-0 items-center rounded px-2 py-0.5 text-xs font-semibold ${TONE[badge.tone]} ${className}`}>{badge.label}</span>
  ) : null;
}
