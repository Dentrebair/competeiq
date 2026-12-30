import { capabilitiesFor } from "@/lib/competitor-capabilities";
import { scopeGap, type ScopeMode } from "@/lib/monitoring-scope";
import { isMonitored, SIGNAL_TYPE_LABELS, type SignalType } from "@/lib/signals";
import type { CompatEvidence } from "@/lib/store-compat";

/**
 * How much of what one competitor can be monitored for is actually being
 * monitored. "Possible" is what its own feed supports (a store that does not
 * publish stock status cannot have inventory tracked, however the toggle is set)
 * and what the owner chose to monitor (a few products cannot show launches), so the figure moves with the store instead of being the same fixed count for
 * everyone. Signals nobody collects yet are not part of it: they are the
 * product's gap, not this competitor's.
 *
 * Client-safe: no imports beyond types and data.
 */

export interface SignalCoverage {
  possible: number;
  tracked: number;
  /** Whole percent of the possible signals being tracked; 0 when none are possible. */
  percent: number;
  /** Live signals that cannot be reported for this store and choice of products, with the reason. */
  unsupported: { signal: SignalType; label: string; note: string }[];
  /** Signals the store supports but that are switched off. */
  off: SignalType[];
  /** The check has not measured this store yet, so "possible" is the optimistic count. */
  provisional: boolean;
}

export function signalCoverage(
  configs: { signal_type: SignalType; enabled: boolean }[],
  evidence: CompatEvidence | null | undefined,
  scopeMode: ScopeMode = "whole_store",
): SignalCoverage {
  const live = capabilitiesFor(evidence)
    .filter((c) => !c.comingSoon)
    .map((c) => {
      const gap = scopeGap(c.signal, scopeMode);
      return gap ? { ...c, available: false, note: gap } : c;
    });
  const supported = live.filter((c) => c.available);
  const trackedSet = new Set(configs.filter(isMonitored).map((c) => c.signal_type));

  const tracked = supported.filter((c) => trackedSet.has(c.signal)).length;
  const possible = supported.length;

  return {
    possible,
    tracked,
    percent: possible === 0 ? 0 : Math.round((tracked / possible) * 100),
    unsupported: live
      .filter((c) => !c.available)
      .map((c) => ({ signal: c.signal, label: SIGNAL_TYPE_LABELS[c.signal], note: c.note })),
    off: supported.filter((c) => !trackedSet.has(c.signal)).map((c) => c.signal),
    provisional: !evidence,
  };
}

/** Switched on, collected by something, and reportable for the products this competitor's owner chose. */
export const isReported = (config: { signal_type: SignalType; enabled: boolean }, competitor: { scope_mode: ScopeMode }): boolean =>
  isMonitored(config) && !scopeGap(config.signal_type, competitor.scope_mode);
