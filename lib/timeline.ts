import { shiftDayKey, utcDayKey } from "@/lib/format";
import { isKnownSignalType, isSignalLive, type SignalType } from "@/lib/signals";
import type { Alert } from "@/lib/types/database";

/**
 * The competitor timeline: what REAL-LEAD recorded for one competitor, how often,
 * and how its prices moved.
 *
 * Built only from persisted alerts, the same rows the feed shows. It does not
 * infer events by comparing against baseline state the app cannot read, and it
 * covers only signals that are live. So every number here means "recorded
 * alerts", never "everything the competitor did": a quiet stretch is no recorded
 * alert, not proof that nothing changed. Pure, no React, so the browser and the
 * tests share it.
 */

export type TimelineRange = "30d" | "90d" | "all";

export const RANGE_DAYS: Record<TimelineRange, number | null> = { "30d": 30, "90d": 90, all: null };

const DAY_MS = 86_400_000;

/** Weekly bars past this many would be too thin to read, so the chart shows the latest. */
export const MAX_WEEKS = 26;

/** Only alerts of a live signal type: a coming-soon signal must not appear as something collected. */
export function timelineAlerts(alerts: Alert[]): Alert[] {
  return alerts.filter((alert) => isKnownSignalType(alert.signal_type) && isSignalLive(alert.signal_type));
}

export function filterTimeline(alerts: Alert[], { range, now }: { range: TimelineRange; now: number }): Alert[] {
  const days = RANGE_DAYS[range];
  const cutoff = days === null ? null : now - days * DAY_MS;
  return alerts
    .filter((alert) => (cutoff === null ? true : Date.parse(alert.created_at) >= cutoff))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

/** The Monday (UTC) of the week a day key falls in. */
export function weekStartKey(dayKey: string): string {
  const weekday = new Date(`${dayKey}T00:00:00Z`).getUTCDay(); // 0 = Sunday
  return shiftDayKey(dayKey, -((weekday + 6) % 7));
}

export type Bucket = { key: string; unit: "day" | "week"; total: number; bySignal: Partial<Record<SignalType, number>> };

/**
 * Counts per day (last 30 days) or per week (longer), oldest first, with empty
 * buckets kept so a quiet stretch shows as a gap and not as a missing bar.
 * "All" starts at the first recorded alert rather than inventing earlier weeks.
 */
export function buckets(alerts: Alert[], range: TimelineRange, now: number): Bucket[] {
  const today = utcDayKey(new Date(now).toISOString());
  const unit: Bucket["unit"] = range === "30d" ? "day" : "week";

  let start: string;
  if (range === "30d") start = shiftDayKey(today, -29);
  else if (range === "90d") start = weekStartKey(shiftDayKey(today, -89));
  else {
    const first = alerts.map((a) => utcDayKey(a.created_at)).filter((k) => k !== "unknown").sort()[0];
    start = first ? weekStartKey(first) : weekStartKey(today);
  }

  const keys: string[] = [];
  const step = unit === "day" ? 1 : 7;
  const end = unit === "day" ? today : weekStartKey(today);
  for (let key = start; key <= end; key = shiftDayKey(key, step)) keys.push(key);
  const shown = unit === "week" ? keys.slice(-MAX_WEEKS) : keys;

  const map = new Map<string, Bucket>(shown.map((key) => [key, { key, unit, total: 0, bySignal: {} }]));
  for (const alert of alerts) {
    const day = utcDayKey(alert.created_at);
    if (day === "unknown") continue;
    const bucket = map.get(unit === "day" ? day : weekStartKey(day));
    if (!bucket || !isKnownSignalType(alert.signal_type)) continue;
    bucket.total += 1;
    bucket.bySignal[alert.signal_type] = (bucket.bySignal[alert.signal_type] ?? 0) + 1;
  }
  return shown.map((key) => map.get(key)!);
}

/** The alerts that fall in one bar, newest first. */
export function alertsInBucket(alerts: Alert[], bucket: Pick<Bucket, "key" | "unit">): Alert[] {
  return alerts
    .filter((alert) => {
      const day = utcDayKey(alert.created_at);
      if (day === "unknown") return false;
      return (bucket.unit === "day" ? day : weekStartKey(day)) === bucket.key;
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export type PriceNote = { title: string; before: number; after: number; currency: string | null };

/** Price moves recorded in a bar, for the hover. A change missing either price is left out, not guessed. */
export function priceNotes(alerts: Alert[]): PriceNote[] {
  const notes: PriceNote[] = [];
  for (const alert of alerts) {
    if (alert.signal_type !== "sku_price_change" || alert.event === "price_cut_held") continue;
    if (typeof alert.previous_price !== "number" || typeof alert.current_price !== "number") continue;
    notes.push({
      title: alert.product_title ?? alert.product_handle ?? "A product",
      before: alert.previous_price,
      after: alert.current_price,
      currency: alert.currency,
    });
  }
  return notes;
}
