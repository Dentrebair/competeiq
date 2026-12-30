import { AdBadge } from "@/components/alerts/ad-badge";
import { SeverityChip, SignalTag, severityRail } from "@/components/ui/chips";
import { Chevron } from "@/components/ui/field";
import { eventBadge } from "@/lib/alert-events";
import { alertTitle, severityReason } from "@/lib/alert-title";
import { getSignalStatus } from "@/lib/signal-status";
import type { Alert, SignalConfig } from "@/lib/types/database";

/**
 * One line per alert on a wide screen. On anything narrower the same parts stack, so a
 * headline is never squeezed out by the columns beside it.
 */
const COLUMNS = "@5xl:grid-cols-[168px_minmax(0,1fr)_150px_200px_24px]";
const AREAS =
  "grid-cols-[auto_minmax(0,1fr)] [grid-template-areas:'severity_open'_'title_title'_'signal_status'] @5xl:[grid-template-areas:'severity_title_signal_status_open']";

const STATUS_TONE = {
  fresh: "text-accent font-medium",
  watch: "text-sev-medium font-medium",
  stable: "text-sev-low",
  quiet: "text-ink-faint",
};

export const AlertRowHeadings = () => (
  <div className={`hidden gap-4 border-b border-border py-2.5 pl-6 pr-5 @5xl:grid ${COLUMNS}`}>
    {["Severity", "Change", "Signal", "Signal status"].map((heading) => (
      <span key={heading} className="eyebrow">
        {heading}
      </span>
    ))}
  </div>
);

/**
 * Closed rows carry four things only: headline, severity, signal, time. The evidence and the
 * decisions live in the open state — a queue where every row shouts its full reasoning is
 * the noise this product exists to remove.
 */
export function AlertRow({ alert, config, open, onToggle }: { alert: Alert; config: SignalConfig | undefined; open: boolean; onToggle: () => void }) {
  const status = getSignalStatus(config?.last_change_at ?? null, config?.change_count_30d ?? 0, alert.created_at);
  return (
    <>
      <span
        aria-hidden
        className={`absolute inset-y-0 left-0 w-1 ${severityRail(alert.severity, alert.ai_available)} ${alert.ai_available ? "" : "opacity-70"}`}
      />
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className={`grid w-full items-center gap-x-4 gap-y-2 py-4 pl-6 pr-5 text-left transition-colors hover:bg-surface-sunken ${AREAS} ${COLUMNS} ${
          alert.is_read ? "opacity-70" : ""
        }`}
      >
        <span className="[grid-area:severity]">
          <SeverityChip severity={alert.severity} aiAvailable={alert.ai_available} reason={severityReason(alert)} />
        </span>
        <span className="min-w-0 [grid-area:title]">
          <span className="line-clamp-2 text-base font-semibold text-ink">{alertTitle(alert)}</span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-muted">
            {[alert.competitor_name, eventBadge(alert.event)].filter(Boolean).join(" · ")}
            <AdBadge alert={alert} />
          </span>
        </span>
        <span className="[grid-area:signal]">
          <SignalTag type={alert.signal_type} badge className="text-sm" />
        </span>
        <span className={`truncate text-right text-sm [grid-area:status] @5xl:text-left ${STATUS_TONE[status.color]}`} title={status.message}>
          {status.message}
        </span>
        <span aria-hidden className={`justify-self-end text-ink-faint transition-transform [grid-area:open] ${open ? "rotate-180" : ""}`}>
          <Chevron />
        </span>
      </button>
    </>
  );
}
