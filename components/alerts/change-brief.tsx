import { BeforeAfter } from "@/components/ui/chips";
import { TileLabel } from "@/components/ui/icon";
import { Points } from "@/components/ui/points";
import { factLines } from "@/lib/alert-events";
import { whatChanged } from "@/lib/alert-facts";
import { alertMovement } from "@/lib/alert-title";
import { formatPrice } from "@/lib/format";
import type { Alert } from "@/lib/types/database";

/** One change in a few lines: the figures, and what else was measured. Written by code, never by AI. */
export function ChangeBrief({ alert }: { alert: Alert }) {
  const before = formatPrice(alert.previous_price, alert.currency);
  const after = formatPrice(alert.current_price, alert.currency);
  const priced = Boolean(before && after);
  const movement = priced ? null : alertMovement(alert);
  // With figures under it, the heading has already said the whole sentence.
  const points = [...(priced || movement ? [] : [whatChanged(alert) ?? alert.summary]), ...factLines(alert)];

  return (
    <div className="flex max-w-2xl flex-col gap-3">
      {priced || movement ? (
        <p className="tabular flex flex-wrap items-center gap-x-3 gap-y-1.5 text-lg">
          <BeforeAfter before={before} after={after} />
          {movement ? <span className="font-medium text-ink">{movement}</span> : null}
        </p>
      ) : null}
      {points.length ? (
        <div>
          <TileLabel icon="eye" hue="sky">
            What we found
          </TileLabel>
          <Points points={points} className="mt-2" />
        </div>
      ) : null}
    </div>
  );
}
