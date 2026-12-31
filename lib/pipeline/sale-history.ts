import type { AlertEvent, AlertFacts } from "@/lib/alert-events";
import type { SaleHistory } from "@/lib/offer-facts";

/**
 * Whether a sale is unusual for this store or something it does every few weeks, from what
 * our own earlier checks read. Only as good as how often we looked, so "first in 90 days" is
 * said only after 90 days of close watching. Before that it is "the first we've seen".
 */

export const HISTORY_DAYS = 90;
/** The same bar a promotion has to clear to be reported (growth-rules.ts). */
export const SALE_PCT = 10;
/** This many of them on sale together is the group's sale. */
const GROUP = 3;
/** A weekend sale fits inside a longer gap than this, and would be missed. */
const CLOSE_WATCH_DAYS = 3;
const OFTEN = 3;
const SAME_PCT = 2;
const SAME_TIMES = 2;
const DAY_MS = 86_400_000;

/** One earlier check, as far as the products now on sale are concerned. */
export type EarlierCheck = {
  at: string;
  /** How many of them it found on sale, and the usual discount among those. */
  discounted: number;
  pct: number | null;
};

export type Watched = {
  /** In the last 90 days, oldest first, without the one going on now. */
  checks: EarlierCheck[];
  /** The first time we ever read any of these products. */
  since: string | null;
};

export function saleHistory({ checks, since }: Watched, sale: { products: number; pct: number }, now: Date): SaleHistory | undefined {
  if (checks.length === 0 || !since) return undefined;
  const needed = Math.min(GROUP, sale.products);

  const sales: number[] = [];
  let on = false;
  for (const { discounted, pct } of checks) {
    const running = discounted >= needed;
    if (running && !on) sales.push(pct ?? 0);
    on = running;
  }
  // Still running at the last check: this is that same sale getting deeper, not another one.
  if (on) sales.pop();

  const start = Math.max(Date.parse(since), now.getTime() - HISTORY_DAYS * DAY_MS);
  const moments = [start, ...checks.map(({ at }) => Date.parse(at)), now.getTime()];
  const longestGap = Math.max(...moments.slice(1).map((moment, i) => moment - moments[i]));
  const full = now.getTime() - Date.parse(since) >= HISTORY_DAYS * DAY_MS && longestGap <= CLOSE_WATCH_DAYS * DAY_MS;

  const same = sales.filter((pct) => Math.abs(pct - sale.pct) <= SAME_PCT).length;
  return {
    kind: sales.length === 0 ? "first" : sales.length >= OFTEN || same >= SAME_TIMES ? "often" : "some",
    earlier: sales.length,
    checks: checks.length,
    since: new Date(start).toISOString().slice(0, 10),
    ...(full ? { full: true } : {}),
  };
}

const LOWER = { high: "medium", medium: "low", low: "low" } as const;

/**
 * How much a sale matters once we know how usual it is. A routine one is one step less
 * urgent, unless others are discounting the same thing. A real first is never merely medium,
 * unless we know nobody is advertising it.
 */
export function severityWithHistory<S extends "high" | "medium" | "low">(change: { event: AlertEvent; severity: S; facts: AlertFacts }): S | "high" | "medium" | "low" {
  const { sale_history: history, also_discounting: others, ads } = change.facts;
  if (change.event !== "promotion" || !history) return change.severity;
  if (history.kind === "often" && !others?.length) return LOWER[change.severity];
  if (history.kind === "first" && history.full && change.severity === "medium" && ads?.status !== "none") return "high";
  return change.severity;
}
