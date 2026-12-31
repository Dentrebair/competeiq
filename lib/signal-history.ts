import { AUTOMATIC_CHECK_HOURS } from "@/lib/quotas";
import { SIGNAL_TYPES, isSignalLive, type SignalType } from "@/lib/signals";
import type { Competitor, SignalConfig } from "@/lib/types/database";

/**
 * What is known about each signal in the history chart.
 *
 * `silent` means switched on, but nothing was ever recorded. That can be a quiet
 * competitor or something not being collected, and the data cannot tell them apart, so the
 * chart never shows it as calm.
 */
export interface SignalCoverage {
  state: "collected" | "silent" | "off" | "coming_soon";
  /** How often it is checked, e.g. "Daily". Null when nothing is set up. */
  cadence: string | null;
}

/** How far back the chart can look. */
export const HISTORY_DAYS = 120;

function cadenceLabel(hours: number): string {
  if (hours === Infinity) return "When you run a check";
  if (hours === 24) return "Daily";
  if (hours === 168) return "Weekly";
  return hours % 24 === 0 ? `Every ${hours / 24}d` : `Every ${hours}h`;
}

export function signalCoverageByType(
  configs: Pick<SignalConfig, "competitor_id" | "signal_type" | "frequency_hours" | "enabled">[],
  competitors: Pick<Competitor, "id" | "auto_check">[],
  recorded: { signal_type: string }[],
): Record<SignalType, SignalCoverage> {
  const automatic = new Set(competitors.filter((c) => c.auto_check).map((c) => c.id));
  // Competitors can differ. The fastest decides how soon anything reaches the chart.
  const fastest = new Map<SignalType, number>();
  for (const { competitor_id, signal_type, frequency_hours, enabled } of configs) {
    if (!enabled) continue;
    const hours = automatic.has(competitor_id) ? Math.max(frequency_hours, AUTOMATIC_CHECK_HOURS) : Infinity;
    fastest.set(signal_type, Math.min(hours, fastest.get(signal_type) ?? Infinity));
  }
  const seen = new Set(recorded.map((alert) => alert.signal_type));

  return Object.fromEntries(
    SIGNAL_TYPES.map((signal): [SignalType, SignalCoverage] => {
      if (!isSignalLive(signal)) return [signal, { state: "coming_soon", cadence: null }];
      const hours = fastest.get(signal);
      if (hours === undefined) return [signal, { state: "off", cadence: null }];
      return [signal, { state: seen.has(signal) ? "collected" : "silent", cadence: cadenceLabel(hours) }];
    }),
  ) as Record<SignalType, SignalCoverage>;
}
