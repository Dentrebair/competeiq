"use client";

import { useEffect, useId, useState } from "react";

import { createClient } from "@/lib/supabase/client";
import type { ScrapeRun, SignalConfig } from "@/lib/types/database";

/** Same caution as isRenderableAlert in alerts-table.tsx: Realtime can deliver a partial row. */
function isRenderableScrapeRun(row: unknown): row is ScrapeRun {
  if (!row || typeof row !== "object") return false;
  const candidate = row as Partial<ScrapeRun>;
  return (
    typeof candidate.run_id === "string" && typeof candidate.status === "string"
  );
}

function isRenderableSignalConfig(row: unknown): row is SignalConfig {
  if (!row || typeof row !== "object") return false;
  const candidate = row as Partial<SignalConfig>;
  return (
    typeof candidate.signal_type === "string" && typeof candidate.competitor_id === "string"
  );
}

const ACTIVE_RUN_STATUSES = new Set<ScrapeRun["status"]>([
  "running",
  "processing",
]);

/** Whether a run is still in flight — used to disable Run Now and drive the spinner. */
export function isRunActive(run: ScrapeRun | null): boolean {
  return run !== null && ACTIVE_RUN_STATUSES.has(run.status);
}

/**
 * Live status for one competitor's most recent scrape run — what "Run Now"
 * actually did, not just whether the click succeeded. Seeded from the
 * server-rendered row, then kept current over Realtime (supabase/11): a
 * fresh start_scrape INSERTs the row, and process_apify_run (or the
 * stale-run sweep, on a lost webhook) UPDATEs it as the run moves through
 * running -> processing -> succeeded/failed.
 *
 * Pulled out of RunProgress so the run's live status can drive more than one
 * piece of UI — the progress bar AND the Run Now button's disabled/spinner
 * state both need it. Before this split, the button only knew about a run it
 * had itself started this session (via local `runningId` state): a run
 * fired by the competitor's own cron schedule updated the bar correctly but
 * left the button looking idle and clickable the whole time.
 */
export function useLiveScrapeRun(competitorId: string, initial: ScrapeRun | null): ScrapeRun | null {
  // No effect syncs `initial` into state — callers pass key={competitorId} so
  // switching competitors remounts this fresh instead, which is also what
  // correctly resets the Realtime subscription below.
  const [run, setRun] = useState<ScrapeRun | null>(initial);

  // Per-instance, not just per-competitor: this hook can be used more than
  // once for the same competitor at once. Supabase's client keys channels by
  // name, so two instances sharing `scrape-runs-${competitorId}` collide —
  // the second `.on()` call throws "cannot add postgres_changes callbacks
  // ... after subscribe()" against the first instance's already-subscribed
  // channel, an uncaught error that took the whole page down. Each instance
  // getting its own unique channel name fixes that; both still filter on the
  // same competitor_id and so both still receive every update.
  const instanceId = useId();

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`scrape-runs-${competitorId}-${instanceId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "scrape_runs",
          filter: `competitor_id=eq.${competitorId}`,
        },
        (payload) => {
          if (!isRenderableScrapeRun(payload.new)) return;
          const row = payload.new;
          setRun((prev) => {
            // A competitor can have more than one run in flight (Run Now while
            // the schedule also fired) — only replace state with the newest.
            if (
              prev &&
              prev.run_id !== row.run_id &&
              prev.started_at > row.started_at
            )
              return prev;
            return row;
          });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [competitorId, instanceId]);

  return run;
}

/**
 * Live signal_configs for one competitor — same Realtime pattern as
 * RunProgress (supabase/15 adds this table to the publication). Without it,
 * "N signals tracked" only updated after a full Next.js revalidate: toggling
 * a signal in "Manage monitoring" left every other rendering of that count
 * stale until something forced the page to re-fetch.
 *
 * Unlike RunProgress, this DOES resync from `initial` on a competitorId
 * change — it's used both from a component keyed per-competitor (where a
 * remount already handles this) and from the page-level signals panel, which
 * stays mounted across competitor selection and would otherwise keep
 * showing the previously-selected competitor's configs until a Realtime
 * event happened to arrive for the new one.
 */
export function useLiveSignalConfigs(competitorId: string, initial: SignalConfig[]): SignalConfig[] {
  const [configs, setConfigs] = useState<SignalConfig[]>(initial);
  // React's documented pattern for "reset derived state when an id changes"
  // without an effect: compare during render and adjust synchronously. Doing
  // this in an effect instead would fire one render late and, per the
  // react-hooks lint rule, risks cascading renders.
  const [trackedId, setTrackedId] = useState(competitorId);
  if (competitorId !== trackedId) {
    setTrackedId(competitorId);
    setConfigs(initial);
  }
  const instanceId = useId();

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`signal-configs-${competitorId}-${instanceId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "signal_configs",
          filter: `competitor_id=eq.${competitorId}`,
        },
        (payload) => {
          if (payload.eventType === "DELETE") {
            const old = payload.old as Partial<SignalConfig>;
            if (!old.signal_type) return;
            setConfigs((prev) => prev.filter((c) => c.signal_type !== old.signal_type));
            return;
          }
          if (!isRenderableSignalConfig(payload.new)) return;
          const row = payload.new;
          setConfigs((prev) => {
            const idx = prev.findIndex((c) => c.signal_type === row.signal_type);
            if (idx === -1) return [...prev, row];
            const next = [...prev];
            next[idx] = row;
            return next;
          });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [competitorId, instanceId]);

  return configs;
}

/**
 * Ticks every second — cheap for a handful of competitors, and the only way "40:23" actually counts down.
 *
 * Null until the page has mounted in the browser. The server renders at one moment and
 * the browser hydrates a moment later, so reading the clock during the first render
 * gives the two different countdowns and React throws a hydration error. Both now
 * render "no countdown yet", and the real figure appears on the first tick.
 */
export function useNow(enabled: boolean): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const first = setTimeout(() => setNow(Date.now()), 0);
    const interval = enabled ? setInterval(() => setNow(Date.now()), 1000) : null;
    return () => {
      clearTimeout(first);
      if (interval) clearInterval(interval);
    };
  }, [enabled]);
  return now;
}
