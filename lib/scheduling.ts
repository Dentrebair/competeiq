import { MAX_FREQUENCY_HOURS, MIN_FREQUENCY_HOURS, isMonitored } from "@/lib/signals";
import type { SignalType } from "@/lib/signals";
import { AUTOMATIC_CHECK_HOURS } from "@/lib/quotas";

/**
 * Turning `signal_configs.frequency_hours` into the pg-boss schedule for
 * start_scrape — replaces the Apify Schedules API calls n8n's Config Loader
 * used to make (ADR-0005: "one pg-boss schedule per active competitor, with
 * the interval set by the fastest frequency_hours among its enabled live
 * signals"). Pure, no I/O.
 */

export interface SignalConfigForScheduling {
  signal_type: SignalType;
  frequency_hours: number;
  enabled: boolean;
}

/**
 * The fastest cadence among a competitor's enabled, live signals, or null
 * when none qualify (every signal disabled, or all enabled ones are not yet
 * live — see isSignalLive). Null means: no schedule should exist.
 */
export function fastestEnabledFrequency(configs: SignalConfigForScheduling[]): number | null {
  const hours = configs
    .filter(isMonitored)
    .map((c) => c.frequency_hours);
  return hours.length > 0 ? Math.min(...hours) : null;
}

/**
 * A cron expression for "every N hours", covering the UI's actual choices
 * (components/competitors/monitoring.tsx: 1, 3, 6, 8, 12, 24, 48, 168) and any
 * other value in the CHECK-constrained 1–168 range that divides cleanly.
 *
 * Standard 5-field cron's hour field only spans 0-23, so the "every N hours"
 * step syntax cannot express that once N passes a day — days need the day-of-month field
 * instead. Throws rather than silently producing a wrong cadence for a value
 * that doesn't divide cleanly (e.g. 30) — none of the UI's choices hit that case.
 */
/** Whether an interval maps onto a clean cron: whole hours under a day, or whole days. */
function convertsCleanly(hours: number): boolean {
  return hours < 24 || hours % 24 === 0;
}

/**
 * Whether a cadence can actually be saved and scheduled: within the allowed
 * range *and* expressible as a cron. Checked before a value is written, because
 * one that fails only at scheduling time (30h, say) would be stored and then
 * silently never take effect.
 */
export function isSchedulableFrequency(hours: unknown): hours is number {
  return (
    typeof hours === "number" &&
    Number.isInteger(hours) &&
    hours >= MIN_FREQUENCY_HOURS &&
    hours <= MAX_FREQUENCY_HOURS &&
    convertsCleanly(hours)
  );
}

export function frequencyToCron(hours: number): string {
  if (!Number.isInteger(hours) || hours < 1) {
    throw new Error(`frequency_hours must be a positive integer, got ${hours}`);
  }
  if (hours < 24) return `0 */${hours} * * *`;
  if (hours === 24) return "0 0 * * *";
  if (convertsCleanly(hours)) return `0 0 */${hours / 24} * *`;
  throw new Error(
    `frequency_hours ${hours} does not convert cleanly to cron (must be <24, exactly 24, or a multiple of 24)`,
  );
}

/**
 * How often a competitor is checked without anyone asking, in hours, or null for
 * never. Never is the default: the owner switches automatic checks on per competitor,
 * and even then they run at most once a day whatever `signal_configs` says.
 */
export function automaticCadence(
  competitor: { active: boolean; auto_check: boolean },
  configs: SignalConfigForScheduling[],
): number | null {
  if (!competitor.active || !competitor.auto_check) return null;
  const fastest = fastestEnabledFrequency(configs);
  return fastest === null ? null : Math.max(fastest, AUTOMATIC_CHECK_HOURS);
}

/** What a competitor's schedule should look like right now, or null to clear it. */
export function scheduleFor(
  competitor: { active: boolean; auto_check: boolean },
  configs: SignalConfigForScheduling[],
): { cron: string } | null {
  const hours = automaticCadence(competitor, configs);
  return hours === null ? null : { cron: frequencyToCron(hours) };
}

const DAY_MS = 86_400_000;

/**
 * When a cadence of whole days next fires: midnight UTC, on the days of the month its
 * cron steps through. Not "the last check plus N hours", which is not when it runs.
 */
export function nextCheckAt(hours: number, now: number): number {
  const step = Math.max(1, Math.round(hours / 24));
  let next = (Math.floor(now / DAY_MS) + 1) * DAY_MS;
  while ((new Date(next).getUTCDate() - 1) % step !== 0) next += DAY_MS;
  return next;
}
