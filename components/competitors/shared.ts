import { listInWords } from "@/lib/format";
import { AUTOMATIC_CHECK_HOURS } from "@/lib/quotas";
import { SIGNAL_TYPE_LABELS, type SignalType } from "@/lib/signals";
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

const WATCHED: Partial<Record<SignalType, string>> = {
  sku_price_change: "prices",
  promo_discount: "sales",
  inventory_status: "stock",
  catalog_change: "new products",
};

/** "prices, sales and stock" */
export const watchedInWords = (signals: SignalType[]): string =>
  listInWords(signals.flatMap((signal) => WATCHED[signal] ?? []));

/** The same words as the name of a switch: "Prices". */
export const watchTitle = (signal: SignalType): string => {
  const words = WATCHED[signal] ?? SIGNAL_TYPE_LABELS[signal];
  return words[0].toUpperCase() + words.slice(1);
};

/** Nothing faster than a day: that is the limit on automatic checks (lib/quotas.ts). */
export const CADENCE_CHOICES = [AUTOMATIC_CHECK_HOURS, 48, 168] as const;

export function cadenceLabel(hours: number): string {
  if (hours === 24) return "Daily";
  if (hours === 168) return "Weekly";
  if (hours % 24 === 0) return `Every ${hours / 24} days`;
  return `Every ${hours}h`;
}

