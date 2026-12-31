import { BeforeAfter } from "@/components/ui/chips";
import { factLines } from "@/lib/alert-events";
import { whatChanged } from "@/lib/alert-facts";
import { alertMovement } from "@/lib/alert-title";
import { formatDelta, formatPrice } from "@/lib/format";
import type { Alert } from "@/lib/types/database";

/** Everything measured about a change: the figures, the products it covers, one sentence, and the rest unless `facts` is off. */
export function EvidenceBody({
  alert,
  size = "base",
  facts = true,
  className = "",
}: {
  alert: Alert;
  size?: "base" | "lg";
  /** Off where they are already on the screen. */
  facts?: boolean;
  className?: string;
}) {
  const hasFigures =
    typeof alert.previous_price === "number" && typeof alert.current_price === "number";
  const movement = hasFigures ? null : alertMovement(alert);
  const products = alert.facts?.product_count ? (alert.facts.products ?? []) : [];
  const more = (alert.facts?.product_count ?? 0) - products.length;

  return (
    <div className={`flex flex-col gap-2.5 ${className}`}>
      {hasFigures ? <EvidenceLine alert={alert} size={size} /> : null}
      {movement ? <p className="text-base font-medium text-ink">{movement}</p> : null}
      {products.length ? (
        <ul className="flex flex-col gap-1 text-sm text-ink-muted">
          {products.map((product, index) => {
            const before = formatPrice(product.before ?? null, alert.currency);
            const after = formatPrice(product.after ?? null, alert.currency);
            return (
              <li key={index} className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="min-w-0">{product.title}</span>
                {after ? (
                  <span className="tabular text-ink">
                    {before ? <s className="mr-1.5 text-ink-faint">{before}</s> : null}
                    {after}
                  </span>
                ) : null}
              </li>
            );
          })}
          {more > 0 ? <li className="text-ink-faint">and {more} more</li> : null}
        </ul>
      ) : null}
      <p className="text-base leading-relaxed text-ink-muted">{whatChanged(alert) ?? alert.summary}</p>
      {(facts ? factLines(alert) : []).map((line) => (
        <p key={line} className="text-sm font-medium text-ink">
          {line}
        </p>
      ))}
    </div>
  );
}

/**
 * Evidence: before → after, plus the delta.
 *
 * Returns null unless both sides are known. Only price and promo signals carry
 * machine-readable values today — a catalogue or copy change has no stored
 * "before", and drawing an arrow with a blank on one end would read as "it was
 * nothing", which for a price is a claim we cannot make.
 */
function EvidenceLine({ alert, size = "base" }: { alert: Alert; size?: "base" | "lg" }) {
  const before = formatPrice(alert.previous_price, alert.currency);
  const after = formatPrice(alert.current_price, alert.currency);
  const delta = formatDelta(alert.delta_pct);
  if (!before || !after) return null;

  const dropped = typeof alert.delta_pct === "number" && alert.delta_pct < 0;

  return (
    <p
      className={`tabular flex flex-wrap items-baseline gap-x-2.5 gap-y-1 ${
        size === "lg" ? "text-xl" : "text-base"
      }`}
    >
      <BeforeAfter before={before} after={after} />
      {/*
        The percentage is the number the operator scans for, so it carries the
        most weight in the line: bold, and on its own wash so it separates from
        the two prices either side of it rather than reading as a third figure.
      */}
      {delta ? (
        <span
          className={`rounded-sm px-2 py-0.5 font-semibold ${
            size === "lg" ? "text-[17px]" : "text-base"
          } ${dropped ? "bg-red-wash text-red-ink" : "bg-green-wash text-green-ink"}`}
        >
          {delta}
        </span>
      ) : null}
      {alert.product_title && alert.signal_type !== "catalog_change" ? (
        <span className={`font-medium text-ink-muted ${size === "lg" ? "text-base" : "text-base"}`}>
          {alert.product_title}
        </span>
      ) : null}
    </p>
  );
}
