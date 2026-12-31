import { alertSurface, isFirstCheck } from "@/lib/alert-events";
import { normalizeSeverity, SEVERITY_ORDER, type Alert, type Competitor } from "@/lib/types/database";

/** What the Overview lists: one line per competitor, and the changes behind it. */

/** Changes listed under one competitor. The rest are on the Alerts page. */
export const CHANGES_SHOWN = 8;

export interface CompetitorChanges {
  key: string;
  name: string;
  /** "past" is a competitor that was removed. What it changed is kept. */
  status: "following" | "paused" | "past";
  /** Most urgent first, at most CHANGES_SHOWN of them. */
  changes: Alert[];
  /** How many there were in all. */
  total: number;
  /** Waiting for the owner, but too far down to be in `changes`. */
  waitingBeyond: number;
  latestAt: string | null;
  /** How many products the first check saved, when that is all that has happened so far. */
  firstCheckProducts: number | null;
}

type Waiting = Pick<Alert, "is_read" | "severity" | "ai_available" | "event" | "product_title">;

/** Whether a change still waits for the owner. The first look at a store is not one. */
export const needsAttention = (alert: Waiting): boolean => !alert.is_read && !isFirstCheck(alert) && alertSurface(alert) === "attention";

/**
 * Which followed competitor an alert belongs to, or none. An alert loses its link when its
 * competitor is removed but keeps the name, so following the same store again brings its
 * history back.
 */
export function followedBy(competitors: Pick<Competitor, "id" | "name">[]) {
  const known = new Set(competitors.map(({ id }) => id));
  const idByName = new Map(competitors.map(({ id, name }) => [name, id]));
  return ({ competitor_id, competitor_name }: Pick<Alert, "competitor_id" | "competitor_name">): string | undefined =>
    competitor_id && known.has(competitor_id) ? competitor_id : idByName.get(competitor_name);
}

/**
 * Most urgent first, then newest. Read ones keep their place, so marking one read never
 * moves the list under the owner's cursor.
 */
function byUrgency(a: Alert, b: Alert): number {
  const small = (alert: Alert) => Number(alertSurface(alert) === "weekly");
  const rank = (alert: Alert) => SEVERITY_ORDER.indexOf(normalizeSeverity(alert.severity));
  return small(a) - small(b) || rank(a) - rank(b) || b.created_at.localeCompare(a.created_at);
}

function summarise(key: string, name: string, status: CompetitorChanges["status"], alerts: Alert[]): CompetitorChanges {
  const changes = alerts.filter((alert) => !isFirstCheck(alert)).sort(byUrgency);
  const first = alerts.find(isFirstCheck);
  return {
    key,
    name,
    status,
    changes: changes.slice(0, CHANGES_SHOWN),
    total: changes.length,
    waitingBeyond: changes.slice(CHANGES_SHOWN).filter(needsAttention).length,
    latestAt: changes.reduce<string | null>((latest, { created_at }) => (latest && latest > created_at ? latest : created_at), null),
    firstCheckProducts: first?.facts?.product_count ?? (Number(/(\d+) products?/.exec(first?.product_title ?? "")?.[1]) || null),
  };
}

/** Where a change is shown. "earlier" has nothing waiting: read, left behind by a store no longer followed, or a first look. */
export type AlertTab = "attention" | "weekly" | "earlier";

/** The one rule behind the tabs on Alerts and the numbers on the Overview. */
export function tabOf(competitors: Pick<Competitor, "id" | "name">[]) {
  const followed = followedBy(competitors);
  return (alert: Waiting & Pick<Alert, "competitor_id" | "competitor_name">): AlertTab => {
    if (alert.is_read || !followed(alert) || isFirstCheck(alert)) return "earlier";
    return needsAttention(alert) ? "attention" : "weekly";
  };
}

/** Every competitor still on the list, changed or not, then the removed ones that left changes behind. */
export function changesByCompetitor(
  competitors: Pick<Competitor, "id" | "name" | "active">[],
  alerts: Alert[],
): { current: CompetitorChanges[]; past: CompetitorChanges[] } {
  const followed = followedBy(competitors);
  const own = new Map<string, Alert[]>();
  const removed = new Map<string, Alert[]>();

  for (const alert of alerts) {
    const id = followed(alert);
    const [group, key] = id ? [own, id] : [removed, alert.competitor_name];
    group.set(key, [...(group.get(key) ?? []), alert]);
  }

  const waiting = (group: CompetitorChanges) => group.changes.filter(needsAttention).length + group.waitingBeyond;
  const byNeed = (a: CompetitorChanges, b: CompetitorChanges) =>
    waiting(b) - waiting(a) || (b.latestAt ?? "").localeCompare(a.latestAt ?? "") || a.name.localeCompare(b.name);

  return {
    current: competitors
      .map(({ id, name, active }) => summarise(id, name, active ? "following" : "paused", own.get(id) ?? []))
      .sort(byNeed),
    past: [...removed].map(([name, list]) => summarise(name, name, "past", list)).filter(({ total }) => total > 0).sort(byNeed),
  };
}
