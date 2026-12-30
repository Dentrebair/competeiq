import { AUTOMATIC_CHECK_HOURS } from "@/lib/quotas";
import type { SignalType } from "@/lib/signals";
import type { CompatEvidence } from "@/lib/store-compat";
import type { Alert, Competitor, ScrapeRun, SignalConfig } from "@/lib/types/database";

export interface CompetitorRow extends Competitor {
  configs: SignalConfig[];
  latest: Alert | null;
  latestRun: ScrapeRun | null;
  /** Recorded alerts of live signals, for the change-history graph. */
  history: Alert[];
  /** What the store's feed can deliver, from the worker's last check (supabase/25). Null until measured. */
  evidence: CompatEvidence | null;
}

/** Grouped the way an owner thinks about them, not the way they are stored. */
export const GROUPS: { label: string; signals: SignalType[] }[] = [
  { label: "Commercial", signals: ["sku_price_change", "promo_discount", "inventory_status"] },
  {
    label: "Storefront",
    signals: ["catalog_change", "website_change", "ad_creative"],
  },
  { label: "Audience", signals: ["review_sentiment", "newsletter"] },
];

/** Nothing faster than a day: that is the limit on automatic checks (lib/quotas.ts). */
export const CADENCE_CHOICES = [AUTOMATIC_CHECK_HOURS, 48, 168] as const;

export function cadenceLabel(hours: number): string {
  if (hours === 24) return "Daily";
  if (hours === 168) return "Weekly";
  if (hours % 24 === 0) return `Every ${hours / 24} days`;
  return `Every ${hours}h`;
}

