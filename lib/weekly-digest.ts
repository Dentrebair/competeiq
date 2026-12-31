import { alertSurface, isFirstCheck } from "@/lib/alert-events";
import type { Alert } from "@/lib/types/database";

/**
 * The weekly digest: a week's quieter changes, sorted into a few lists.
 *
 * Built from saved alerts every time it is opened. No model call and no schedule, so
 * it costs nothing and is there whether checks run automatically or by hand.
 */

const DAY_MS = 86_400_000;

/** Monday 00:00 UTC of the week `at` falls in. */
export function weekStart(at: number): number {
  const day = Math.floor(at / DAY_MS);
  // 1 January 1970 was a Thursday, three days after a Monday.
  return (day - ((day + 3) % 7)) * DAY_MS;
}

export const WEEK_MS = 7 * DAY_MS;

export type DigestSection = { title: string; note: string; alerts: Alert[] };

export type WeeklyDigest = {
  sections: DigestSection[];
  /** Alerts that week that needed attention. They are in the alert list, not repeated here. */
  important: number;
};

const SECTIONS: { title: string; note: string; has: (alert: Alert) => boolean }[] = [
  {
    title: "Price cuts that lasted",
    note: "Still at the lower price after two weeks. Likely their new price, not a test.",
    has: (a) => a.event === "price_cut_held",
  },
  {
    title: "Likely bestsellers",
    note: "Sold out again after a restock at least twice in 30 days.",
    has: (a) => Boolean(a.facts?.bestseller),
  },
  { title: "New products", note: "What they are adding, and at what price.", has: (a) => a.event === "launch" },
  { title: "No longer sold", note: "Missing in checks at least 48 hours apart.", has: (a) => a.event === "removal" },
  { title: "Back in stock", note: "Customers can buy these there again.", has: (a) => a.event === "back_in_stock" },
  { title: "Other small changes", note: "Below the level that needs attention.", has: () => true },
];

/** Each alert appears once, under the first heading that fits. */
export function weeklyDigest(alerts: Alert[], start: number): WeeklyDigest {
  const week = alerts.filter((alert) => {
    const at = Date.parse(alert.created_at);
    return at >= start && at < start + WEEK_MS && !isFirstCheck(alert);
  });
  const sections: DigestSection[] = SECTIONS.map(({ title, note }) => ({ title, note, alerts: [] }));
  let important = 0;
  for (const alert of week) {
    const quiet = alertSurface(alert) === "weekly";
    if (!quiet) important += 1;
    // A bestseller selling out needs attention and is also a trend worth seeing here.
    if (!quiet && !alert.facts?.bestseller) continue;
    const index = SECTIONS.findIndex((section) => section.has(alert));
    if (index !== -1) sections[index].alerts.push(alert);
  }
  return { sections: sections.filter((section) => section.alerts.length > 0), important };
}
