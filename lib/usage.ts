/** Counting a brand's use the way the database does: in UTC days and months (supabase/36, 37). */

export const utcDayStart = (now: Date): string => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
export const utcMonthStart = (now: Date): string => new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();

/** How many entries of one kind there are, since a moment if one is given. */
export const usageOf = (entries: { kind: string; created_at: string }[] | null, kind: string, since?: string): number =>
  (entries ?? []).filter((entry) => entry.kind === kind && (!since || Date.parse(entry.created_at) >= Date.parse(since))).length;
