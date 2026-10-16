import type { CompatEvidence } from "@/lib/store-compat";
import { SIGNAL_TYPES, isSignalLive, type SignalType } from "@/lib/signals";

/**
 * What the Shopify integration can monitor for one particular store, from what
 * its own feed showed. Client-safe: types and data only.
 *
 * This reads the store's public feed, so it is known *before* anything runs
 * and before any Apify credits are spent; the first scheduled check is what
 * confirms it. Signals no integration collects yet are listed too, as
 * `comingSoon`, so the operator sees the full set rather than a silently
 * shortened one.
 *
 * "Available" means the integration can deliver the signal here. It does not
 * mean something is happening right now — a store with nothing on sale still
 * gets promotion monitoring, and the note says so rather than implying it is
 * missing.
 */

export interface SignalCapability {
  signal: SignalType;
  available: boolean;
  /** No integration collects this signal yet. Shown, but never selectable. */
  comingSoon: boolean;
  note: string;
}

export function capabilitiesFor(evidence: CompatEvidence | null | undefined): SignalCapability[] {
  const live = SIGNAL_TYPES.filter(isSignalLive);
  const comingSoon = SIGNAL_TYPES.filter((signal) => !isSignalLive(signal));

  const liveCapabilities = live.map((signal): SignalCapability => {
    if (!evidence) {
      return { signal, available: true, comingSoon: false, note: "Not checked yet. Confirmed on the first run." };
    }

    switch (signal) {
      case "sku_price_change":
        return {
          signal,
          available: evidence.pricedCount > 0,
          comingSoon: false,
          note:
            evidence.pricedCount > 0
              ? `${evidence.pricedCount} of ${evidence.sampled} sampled products have a price`
              : "No priced products were found in the feed",
        };
      case "catalog_change":
        return { signal, available: true, comingSoon: false, note: "Alerts when products are added or removed" };
      case "promo_discount":
        return {
          signal,
          available: true,
          comingSoon: false,
          note:
            evidence.onSaleCount > 0
              ? `${evidence.onSaleCount} sampled products are on sale now`
              : "Nothing on sale right now. You will be alerted when a sale appears",
        };
      case "inventory_status":
        return {
          signal,
          available: evidence.availabilityExposed,
          comingSoon: false,
          note: evidence.availabilityExposed
            ? "Stock status is published"
            : "This store does not publish stock status",
        };
      default:
        return { signal, available: false, comingSoon: false, note: "Not available" };
    }
  });

  return [
    ...liveCapabilities,
    ...comingSoon.map(
      (signal): SignalCapability => ({ signal, available: false, comingSoon: true, note: "Coming soon" }),
    ),
  ];
}
