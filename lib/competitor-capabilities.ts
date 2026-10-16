import type { CompatEvidence } from "@/lib/store-compat";
import { SIGNAL_TYPES, isSignalLive, type SignalType } from "@/lib/signals";

/**
 * What the Shopify integration can monitor for one particular store, from what
 * its own feed showed. Client-safe: types and data only.
 *
 * "Available" means the integration can deliver the signal here. It does not
 * mean something is happening right now — a store with nothing on sale still
 * gets promotion monitoring, and the note says so rather than implying it is
 * missing.
 */

export interface SignalCapability {
  signal: SignalType;
  available: boolean;
  note: string;
}

export function capabilitiesFor(evidence: CompatEvidence | null | undefined): SignalCapability[] {
  const live = SIGNAL_TYPES.filter(isSignalLive);

  return live.map((signal): SignalCapability => {
    if (!evidence) {
      return { signal, available: true, note: "Not checked yet. Confirmed on the first run." };
    }

    switch (signal) {
      case "sku_price_change":
        return {
          signal,
          available: evidence.pricedCount > 0,
          note:
            evidence.pricedCount > 0
              ? `${evidence.pricedCount} of ${evidence.sampled} sampled products have a price`
              : "No priced products were found in the feed",
        };
      case "catalog_change":
        return { signal, available: true, note: "Alerts when products are added or removed" };
      case "promo_discount":
        return {
          signal,
          available: true,
          note:
            evidence.onSaleCount > 0
              ? `${evidence.onSaleCount} sampled products are on sale now`
              : "Nothing on sale right now. You will be alerted when a sale appears",
        };
      case "inventory_status":
        return {
          signal,
          available: evidence.availabilityExposed,
          note: evidence.availabilityExposed
            ? "Stock status is published"
            : "This store does not publish stock status",
        };
      default:
        return { signal, available: false, note: "Not available" };
    }
  });
}
