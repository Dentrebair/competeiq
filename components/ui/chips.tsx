import type { Hue } from "@/components/ui/hue";
import { IconTile } from "@/components/ui/icon";
import { TAG, Tag } from "@/components/ui/tag";
import { isKnownSignalType, signalTypeLabel, type SignalType } from "@/lib/signals";
import { normalizeSeverity, type Severity } from "@/lib/types/database";
import type { ReactNode } from "react";

/** The small labels every page shares, in one file so "high" looks the same everywhere. */

/** Red, amber, green: the same three wherever something is graded. */
export const SEVERITY: Record<Severity, { hue: Hue; label: string }> = {
  critical: { hue: "red", label: "Critical" },
  high: { hue: "red", label: "High" },
  medium: { hue: "amber", label: "Medium" },
  low: { hue: "green", label: "Low" },
};

/**
 * How serious a change is, or that nobody could say.
 *
 * `aiAvailable === false` means the AI could not read it, so it is unrated, not low. It keeps
 * its own dashed look for that reason: do not give it a place on the scale.
 */
export function SeverityChip({ severity, aiAvailable = true, className = "" }: { severity: string; aiAvailable?: boolean; className?: string }) {
  if (!aiAvailable) {
    return (
      <span title="The AI couldn't read this change, so it was never rated" className={`${TAG} border border-dashed border-purple bg-purple-wash text-purple-ink ${className}`}>
        Not rated
      </span>
    );
  }
  const { hue, label } = SEVERITY[normalizeSeverity(severity)];
  return <Tag hue={hue} className={className}>{label}</Tag>;
}

/**
 * One shape per signal, so price / promo / catalogue separate at a glance
 * without reading the label. Inline SVG deliberately — seven paths do not
 * justify an icon dependency, and these inherit `currentColor`.
 */
const SIGNAL_ICON: Record<SignalType, ReactNode> = {
  sku_price_change: (
    <>
      <path d="M8.6 2H14v5.4L7.4 14 2 8.6 8.6 2Z" />
      <circle cx="11.1" cy="4.9" r="0.9" />
    </>
  ),
  catalog_change: (
    <>
      <rect x="2" y="2" width="5" height="5" rx="1" />
      <rect x="9" y="2" width="5" height="5" rx="1" />
      <rect x="2" y="9" width="5" height="5" rx="1" />
      <rect x="9" y="9" width="5" height="5" rx="1" />
    </>
  ),
  promo_discount: (
    <>
      <path d="M13 3 3 13" />
      <circle cx="4.6" cy="4.6" r="1.6" />
      <circle cx="11.4" cy="11.4" r="1.6" />
    </>
  ),
  ad_creative: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M6.8 6.3 10 8l-3.2 1.7V6.3Z" />
    </>
  ),
  review_sentiment: (
    <path d="M8 2.2 9.8 5.9l4 .6-2.9 2.8.7 4-3.6-1.9-3.6 1.9.7-4L2.2 6.5l4-.6L8 2.2Z" />
  ),
  website_change: (
    <>
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <path d="M2 6.4h12" />
    </>
  ),
  newsletter: (
    <>
      <rect x="2" y="3.5" width="12" height="9" rx="1.5" />
      <path d="m2.6 5.2 5.4 4 5.4-4" />
    </>
  ),
  inventory_status: (
    <>
      <path d="M8 2 13.5 5v6L8 14 2.5 11V5L8 2Z" />
      <path d="M2.5 5 8 8l5.5-3M8 8v6" />
    </>
  ),
};

/** `signal_type` is free text in the database, so an unknown value must render. */
const UNKNOWN_SIGNAL_ICON: ReactNode = <circle cx="8" cy="8" r="4" />;

/** One colour per kind of change. Says what kind it is, never how serious, so none of them is red, amber or green. */
const SIGNAL_HUE: Partial<Record<SignalType, Hue>> = {
  sku_price_change: "blue",
  promo_discount: "pink",
  catalog_change: "teal",
  inventory_status: "purple",
};
const SIGNAL_TEXT: Partial<Record<Hue, string>> = { blue: "text-blue", pink: "text-pink", teal: "text-teal", purple: "text-purple" };

export const signalHue = (type: string): Hue => (isKnownSignalType(type) && SIGNAL_HUE[type]) || "slate";
/** For bars and dots in charts. */
export const signalTone = (type: string): string => SIGNAL_TEXT[signalHue(type)] ?? "text-slate";

export function SignalIcon({ type, className = "size-4" }: { type: string; className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {isKnownSignalType(type) ? SIGNAL_ICON[type] : UNKNOWN_SIGNAL_ICON}
    </svg>
  );
}

/** The kind of change, as a coloured square. */
export const SignalTile = ({ type, className = "size-7 rounded-lg" }: { type: string; className?: string }) => (
  <IconTile hue={signalHue(type)} className={className}>
    <SignalIcon type={type} className="size-[55%]" />
  </IconTile>
);

/** The kind of change, as an icon and its name. */
export const SignalTag = ({ type, className = "" }: { type: string; className?: string }) => (
  <span className={`inline-flex shrink-0 items-center gap-1.5 text-ink-muted ${className}`}>
    <SignalIcon type={type} className={`size-4 ${signalTone(type)}`} />
    {signalTypeLabel(type)}
  </span>
);

/**
 * before → now, the shape this product is fundamentally about.
 *
 * Renders nothing when either side is missing rather than showing an arrow with
 * a blank on one end — an empty "before" reads as "it was nothing", which for a
 * price is a very different claim from "we do not know what it was".
 */
export function BeforeAfter({
  before,
  after,
  className = "",
}: {
  before: string | null;
  after: string | null;
  className?: string;
}) {
  if (!before || !after) return null;
  return (
    <span className={`inline-flex flex-wrap items-center gap-2 ${className}`}>
      <span className="text-ink-muted line-through">{before}</span>
      <svg aria-hidden viewBox="0 0 16 16" className="size-3.5 shrink-0 text-ink-faint" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M2 8h11M9 4l4 4-4 4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <span className="font-semibold text-ink">{after}</span>
    </span>
  );
}

/**
 * Says so when a page has stopped updating by itself. Nothing while it works: a page that
 * keeps itself up to date needs no badge, and one that has stopped looks like a quiet day.
 */
export const NotUpdating = () => (
  <p role="status" className="flex items-start gap-2 rounded-xl border border-border bg-surface px-4 py-3 text-sm text-ink-muted">
    <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-full bg-orange" />
    Not updating by itself right now. Reload the page to see the latest.
  </p>
);
