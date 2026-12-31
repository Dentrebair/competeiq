import { TimeAgo } from "@/components/time-ago";
import { SeverityChip, SignalTile } from "@/components/ui/chips";
import { alertTitle } from "@/lib/alert-title";
import type { Alert } from "@/lib/types/database";

export const changeRowId = (id: number) => `change-${id}`;

/** One change in a list: what happened, how serious it is and when. The rest opens beside it. */
export function ChangeRow({
  alert,
  selected,
  bold,
  showCompetitor = false,
  onSelect,
}: {
  alert: Alert;
  selected: boolean;
  /** Still waiting for the owner. */
  bold: boolean;
  showCompetitor?: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      id={changeRowId(alert.id)}
      type="button"
      aria-current={selected || undefined}
      onClick={onSelect}
      // The mark is for the reading beside it. On a phone the list is by itself.
      className={`flex w-full gap-3 rounded-xl px-3 py-3 text-left transition-colors ${selected ? "hover:bg-surface-sunken @3xl:bg-blue-wash" : "hover:bg-surface-sunken"}`}
    >
      <SignalTile type={alert.signal_type} className="mt-0.5 size-7 rounded-lg" />
      <span className="min-w-0 flex-1">
        <span className={`line-clamp-2 text-base leading-snug text-ink ${bold ? "font-semibold" : ""}`}>{alertTitle(alert)}</span>
        <span className="tabular mt-1.5 flex items-center gap-2 text-sm text-ink-muted">
          <SeverityChip severity={alert.severity} aiAvailable={alert.ai_available} />
          <span className="truncate">
            {showCompetitor ? `${alert.competitor_name} · ` : ""}
            <TimeAgo iso={alert.created_at} />
          </span>
        </span>
      </span>
    </button>
  );
}
