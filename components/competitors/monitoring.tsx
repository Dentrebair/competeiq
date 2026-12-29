"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState, useTransition } from "react";

import {
  addCompetitor,
  deleteCompetitor,
  setCompetitorActive,
  setAutomaticChecks,
  updateSignalConfig,
  runCompetitorNow,
  type CompetitorActionState,
} from "@/app/actions/competitors";
import { DiscoveryProgress } from "@/components/discovery/discovery-progress";
import { useDiscovery } from "@/components/discovery/use-discovery";
import { Panel, PanelHeading } from "@/components/page-header";
import { CompetitorPicker } from "@/components/store-setup/competitor-picker";
import { TimeAgo } from "@/components/time-ago";
import { ProgressRing } from "@/components/ui/progress-ring";
import { SignalIcon, SignalTag } from "@/components/ui/chips";
import { createClient } from "@/lib/supabase/client";
import { SIGNAL_TYPES, SIGNAL_TYPE_LABELS, isMonitored, isSignalLive, type SignalType } from "@/lib/signals";
import { automaticCadence, nextCheckAt } from "@/lib/scheduling";
import { formatPrice } from "@/lib/format";
import { describeRunSummary } from "@/lib/pipeline/run-summary";
import { signalCoverage } from "@/lib/signal-coverage";
import { ActivityChart } from "@/components/competitors/activity-chart";
import { ProductScopeEditor, ProductScopeFields, ProductScopeStatus } from "@/components/competitors/product-scope";
import { EMPTY_SCOPE_INPUT, scopeGap, type ScopeInput } from "@/lib/monitoring-scope";
import type { CompatEvidence } from "@/lib/store-compat";
import { isBlockedRun } from "@/lib/scrape-runs";
import {
  FASTEST_CHECK_HOURS,
  FREE_TIER_RUN_NOW_COOLDOWN_HOURS,
} from "@/lib/tier";
import type { Alert, Competitor, ScrapeRun, SignalConfig } from "@/lib/types/database";
import { tidyText } from "@/lib/tidy-text";

/**
 * Who is monitored, and how often.
 *
 * The seven signals are grouped the way an operator thinks about them rather
 * than the way they are stored: what a competitor charges, what their shop
 * looks like, and what their customers are saying. The storage order is
 * alphabetical-ish and means nothing to anyone.
 *
 * A signal with no row in `signal_configs` is shown as *not collected in this
 * version* rather than hidden. Coverage the operator cannot see is coverage they
 * will assume they have — and the whole grid quietly implying seven working
 * monitors when four exist is exactly the failure this screen should prevent.
 */

const GROUPS: { label: string; signals: SignalType[] }[] = [
  { label: "Commercial", signals: ["sku_price_change", "promo_discount", "inventory_status"] },
  {
    label: "Storefront",
    signals: ["catalog_change", "website_change", "ad_creative"],
  },
  { label: "Audience", signals: ["review_sentiment", "newsletter"] },
];

/** Nothing faster than a day: that is the limit on automatic checks (lib/tier.ts). */
const CADENCE_CHOICES = [FASTEST_CHECK_HOURS, 48, 168] as const;

function cadenceLabel(hours: number): string {
  if (hours === 24) return "Daily";
  if (hours === 168) return "Weekly";
  if (hours % 24 === 0) return `Every ${hours / 24} days`;
  return `Every ${hours}h`;
}

/** Monitored, and something the current choice of products can actually report. */
function isReported(config: SignalConfig, competitor: Competitor): boolean {
  return isMonitored(config) && !scopeGap(config.signal_type, competitor.scope_mode);
}

export interface CompetitorRow extends Competitor {
  configs: SignalConfig[];
  latest: Alert | null;
  latestRun: ScrapeRun | null;
  /** Recorded alerts of live signals, for the change-history graph. */
  history: Alert[];
  /** What the store's feed can deliver, from the worker's last check (supabase/25). Null until measured. */
  evidence: CompatEvidence | null;
}

function Toggle({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return (
    <label
      className={`relative inline-flex ${disabled ? "" : "cursor-pointer"}`}
    >
      <span className="sr-only">{label}</span>
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="peer sr-only"
      />
      <span className="block h-7 w-12 rounded-full bg-border-strong shadow-inner transition-colors peer-checked:bg-accent peer-disabled:opacity-40 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent" />
      <span className="absolute left-1 top-1 size-5 rounded-full bg-surface shadow-sm transition-transform peer-checked:translate-x-5 peer-disabled:opacity-60" />
    </label>
  );
}

function RunIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={className} fill="currentColor">
      <path d="M4 2.8v10.4a.8.8 0 0 0 1.2.7l8.4-5.2a.8.8 0 0 0 0-1.4L5.2 2.1A.8.8 0 0 0 4 2.8Z" />
    </svg>
  );
}

function PauseIcon({ className = "size-4" }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" className={className} fill="currentColor">
      <rect x="3.3" y="2.5" width="3.2" height="11" rx="1" />
      <rect x="9.5" y="2.5" width="3.2" height="11" rx="1" />
    </svg>
  );
}

function TrashIcon({ className = "size-3.5" }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 16 16"
      className={className}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M2.5 4.5h11M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M6.5 7.5v4M9.5 7.5v4M3.5 4.5l.6 8.2a1 1 0 0 0 1 .9h5.8a1 1 0 0 0 1-.9l.6-8.2" />
    </svg>
  );
}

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
function isRunActive(run: ScrapeRun | null): boolean {
  return run !== null && ACTIVE_RUN_STATUSES.has(run.status);
}

/**
 * Discrete percentage per status — there is no real progress feed from Apify
 * mid-run, so this is a stage indicator dressed as a bar, not a measurement.
 * running/processing get fixed rungs; a subtle pulse on the bar (below)
 * signals "still working" within a stage rather than implying a stalled 35%.
 */
function runProgressPercent(status: ScrapeRun["status"]): number {
  switch (status) {
    case "running":
      return 35;
    case "processing":
      return 70;
    case "succeeded":
    case "failed":
      return 100;
  }
}

/**
 * Plain words for what the pipeline is doing, not the internal status name —
 * an operator was never going to know what "processing" means. Reuses the
 * severity color ramp (orange -> yellow -> green, red on failure) rather
 * than inventing a new palette for the same "how worried should I be" scale.
 */
/**
 * A "failed" run gets a specific reason when one is known — Apify's own
 * literal word (via scrape_runs.apify_status, supabase/18) rather than a
 * single generic "Error" for every kind of failure. Null apify_status means
 * Apify itself succeeded and our own processing failed afterward (empty
 * dataset, model errors) — that's still just "Error", since the fault is
 * ours, not something Apify reported.
 */
function failureLabel(apifyStatus: string | null): string {
  switch (apifyStatus) {
    case "TIMED-OUT":
      return "Timed out";
    case "ABORTED":
      return "Aborted";
    case "UNREACHABLE":
      return "Connection error";
    case "HUNG":
      return "Stalled";
    case "FAILED":
    default:
      return "Error";
  }
}

function runStageLabel(run: ScrapeRun): string {
  switch (run.status) {
    case "running":
      return "Scraping data";
    case "processing":
      return "Analysing changes";
    case "succeeded":
      return "Finished";
    case "failed":
      // Refused by the pre-check: nothing was started, which is different from a run that failed.
      return isBlockedRun(run.run_id) ? "Not started" : failureLabel(run.apify_status);
  }
}

function runStageColor(status: ScrapeRun["status"]): { bar: string; text: string } {
  switch (status) {
    case "running":
      return { bar: "bg-sev-high", text: "text-sev-high" };
    case "processing":
      return { bar: "bg-sev-medium", text: "text-sev-medium" };
    case "succeeded":
      return { bar: "bg-sev-low", text: "text-sev-low" };
    case "failed":
      return { bar: "bg-sev-critical", text: "text-sev-critical" };
  }
}

/**
 * Ticks every second — cheap at free-tier's competitor count, and the only way "40:23" actually counts down.
 *
 * Null until the page has mounted in the browser. The server renders at one moment and
 * the browser hydrates a moment later, so reading the clock during the first render
 * gives the two different countdowns and React throws a hydration error. Both now
 * render "no countdown yet", and the real figure appears on the first tick.
 */
function useNow(enabled: boolean): number | null {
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

function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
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
function useLiveScrapeRun(competitorId: string, initial: ScrapeRun | null): ScrapeRun | null {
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
          // TEMP DEBUG LOGGING — remove once Run Now progress has been
          // verified end-to-end against a real Apify run. Logs both outcomes
          // so success and failure are equally visible in the console.
          if (row.status === "succeeded") {
            console.log("[RunProgress DEBUG] succeeded", {
              competitorId,
              runId: row.run_id,
              startedAt: row.started_at,
              updatedAt: row.updated_at,
            });
          } else if (row.status === "failed") {
            console.log("[RunProgress DEBUG] failed", {
              competitorId,
              runId: row.run_id,
              error: row.error,
              startedAt: row.started_at,
              updatedAt: row.updated_at,
            });
          }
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

/** Purely presentational now — see useLiveScrapeRun for where `run` comes from. */
function RunProgress({ run, starting = false }: { run: ScrapeRun | null; starting?: boolean }) {
  // Run Now was accepted but the worker has not written its first row yet. Say so at
  // once instead of leaving the card looking untouched for the seconds that takes.
  if (starting) {
    return (
      <div className="flex items-center gap-3">
        <ProgressRing percent={5} size={36} spinning label="Starting the check" />
        <span className="text-sm font-medium text-ink-muted">Starting the check…</span>
      </div>
    );
  }

  if (!run) {
    return (
      <div className="flex items-center gap-2">
        <div
          aria-hidden
          className="h-1.5 w-full max-w-32 rounded-full bg-surface-sunken"
        />
        <span className="shrink-0 text-sm text-ink-faint">Never run</span>
      </div>
    );
  }

  const active = isRunActive(run);
  const failed = run.status === "failed";
  const percent = runProgressPercent(run.status);
  const stage = runStageLabel(run);
  const color = runStageColor(run.status);

  return (
    <div className="flex items-center gap-3">
      {failed ? (
        <span
          role="img"
          aria-label="Failed"
          className="grid size-9 shrink-0 place-items-center rounded-full bg-sev-critical-wash text-base font-bold text-sev-critical"
        >
          !
        </span>
      ) : active ? (
        <ProgressRing percent={percent} size={36} spinning label={`${stage}, ${percent}%`} />
      ) : null}
      <span className={`min-w-0 text-sm font-medium ${color.text}`} title={run.error ?? undefined}>
        {stage}
        {failed && run.error ? <span className="font-normal">: {tidyText(run.error)}</span> : null}
        {!active ? (
          <>
            {" · "}
            <TimeAgo iso={run.updated_at} className="font-normal text-ink-faint" />
          </>
        ) : null}
      </span>
    </div>
  );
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
function useLiveSignalConfigs(competitorId: string, initial: SignalConfig[]): SignalConfig[] {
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

function SignalRow({
  competitorId,
  signal,
  config,
  onChanged,
  autoCheck,
  note,
}: {
  competitorId: string;
  signal: SignalType;
  /** Why this signal reports nothing even when it is switched on. */
  note?: string;
  config: SignalConfig | undefined;
  onChanged: (state: CompetitorActionState) => void;
  /** How often only means something while automatic checks are on. */
  autoCheck: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useState<{
    enabled: boolean;
    hours: number;
  } | null>(null);
  const [errorOpen, setErrorOpen] = useState(false);

  // Two different absences, and they need different words.
  //
  // "Coming soon" means no workflow can produce this signal yet, so the toggle
  // is dead regardless of the row behind it — see SIGNAL_AVAILABILITY. A live
  // switch here would read as coverage and quietly become a blind spot.
  //
  // "Not provisioned" means the pipeline supports it but this competitor has no
  // config row, which is a different fix.
  if (!isSignalLive(signal) || !config) {
    const comingSoon = !isSignalLive(signal);
    return (
      <div className="hatched flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3.5">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-base font-medium text-ink-muted">
            <SignalIcon type={signal} className="size-4" />
            {SIGNAL_TYPE_LABELS[signal]}
          </p>
          <p className="mt-0.5 text-sm text-ink-faint">
            {comingSoon
              ? "Coming soon · not collected yet"
              : "Not set up for this competitor"}
          </p>
        </div>
        <Toggle
          checked={false}
          disabled
          onChange={() => {}}
          label={SIGNAL_TYPE_LABELS[signal]}
        />
      </div>
    );
  }

  const enabled = optimistic?.enabled ?? config.enabled;
  const hours = Math.max(optimistic?.hours ?? config.frequency_hours, FASTEST_CHECK_HOURS);

  const patch = (next: { enabled?: boolean; frequency_hours?: number }) => {
    setOptimistic({
      enabled: next.enabled ?? enabled,
      hours: next.frequency_hours ?? hours,
    });
    startTransition(async () => {
      const result = await updateSignalConfig(competitorId, signal, next);
      onChanged(result);
      // Roll back to whatever the server has if the write was rejected — a
      // toggle that stays flipped after a failed save is a lie about what is
      // being collected.
      if (!result.ok) setOptimistic(null);
    });
  };

  return (
    <div
      className={`rounded-xl border border-border px-4 py-3.5 transition-opacity ${
        pending ? "opacity-70" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-base font-medium text-ink">
            <SignalIcon type={signal} className="size-4" />
            {SIGNAL_TYPE_LABELS[signal]}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {autoCheck ? (
              <select
                aria-label={`How often to check ${SIGNAL_TYPE_LABELS[signal]}`}
                value={hours}
                disabled={!enabled}
                onChange={(event) =>
                  patch({ frequency_hours: Number(event.target.value) })
                }
                className="rounded border border-border bg-surface px-1.5 py-0.5 text-sm text-ink-muted
                         disabled:opacity-50 focus:border-accent focus:outline-none"
              >
                {CADENCE_CHOICES.map((choice) => (
                  <option key={choice} value={choice}>
                    {cadenceLabel(choice)}
                  </option>
                ))}
              </select>
            ) : null}
            {config.last_error ? (
              <button
                type="button"
                onClick={() => setErrorOpen((open) => !open)}
                aria-expanded={errorOpen}
                className="max-w-48 truncate text-sm text-sev-critical underline decoration-dotted underline-offset-2 hover:text-sev-critical"
              >
                {errorOpen ? "Hide error" : "Failed, why?"}
              </button>
            ) : config.last_run_at ? (
              <span className="text-sm text-ink-faint">
                ran <TimeAgo iso={config.last_run_at} />
              </span>
            ) : (
              <span className="text-sm text-ink-faint">not run yet</span>
            )}
          </div>
        </div>
        <Toggle
          checked={enabled}
          onChange={(next) => patch({ enabled: next })}
          label={SIGNAL_TYPE_LABELS[signal]}
        />
      </div>
      {note ? <p className="mt-2 text-sm text-ink-muted">{note}</p> : null}
      {errorOpen && config.last_error ? (
        <p className="mt-2 rounded-lg bg-sev-critical-wash px-3 py-2 text-sm text-sev-critical">
          {config.last_error}
        </p>
      ) : null}
    </div>
  );
}

/** Off for every competitor until the owner decides the checks are worth paying for. */
function AutomaticChecks({
  competitor,
  configs,
  onChanged,
}: {
  competitor: CompetitorRow;
  configs: SignalConfig[];
  onChanged: (state: CompetitorActionState) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const on = optimistic ?? competitor.auto_check;
  const hours = automaticCadence({ active: true, auto_check: on }, configs);

  return (
    <div className={`mt-4 flex items-center justify-between gap-4 rounded-xl border border-border p-5 ${pending ? "opacity-70" : ""}`}>
      <div className="min-w-0">
        <p className="text-base font-medium text-ink">Automatic checks</p>
        <p className="mt-1 max-w-xl text-sm text-ink-muted">
          {!on
            ? "Off. This store is checked only when you press Run now."
            : hours === null
              ? "On, but every signal below is switched off, so nothing is checked."
              : `On: ${cadenceLabel(hours).toLowerCase()}, at midnight UTC. Each check uses your Apify credit. If something important changed, AI also writes a briefing at 06:00 UTC.`}
        </p>
      </div>
      <Toggle
        checked={on}
        disabled={pending}
        label={`Automatic checks for ${competitor.name}`}
        onChange={(next) => {
          setOptimistic(next);
          startTransition(async () => {
            const result = await setAutomaticChecks(competitor.id, next);
            onChanged(result);
            if (!result.ok) setOptimistic(null);
          });
        }}
      />
    </div>
  );
}

function AddCompetitor({
  onDone,
  openSlots,
}: {
  onDone: (state: CompetitorActionState) => void;
  /** Free-tier slots left, so alternatives cannot be selected past the limit. */
  openSlots: number;
}) {
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState<CompetitorActionState | null>(null);
  const [scope, setScope] = useState<ScopeInput>(EMPTY_SCOPE_INPUT);
  const alt = useDiscovery();

  const reset = () => {
    setState(null);
  };
  const close = () => {
    reset();
    setScope(EMPTY_SCOPE_INPUT);
    setOpen(false);
  };

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => {
          reset();
          setOpen(true);
        }}
        className="rounded-xl bg-solid px-5 py-3 text-base font-semibold text-solid-ink transition-all hover:bg-solid-hover hover:shadow-md"
      >
        + Add competitor
      </button>
    );
  }

  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <form
        // onSubmit, not a form action: React resets the form after an action, which would
        // blank the product choice and everything typed whenever an add is refused.
        onSubmit={(event) => {
          event.preventDefault();
          const formData = new FormData(event.currentTarget);
          startTransition(async () => {
            reset();
            const name = String(formData.get("name") ?? "").trim();
            const url = String(formData.get("url") ?? "").trim();
            const result = await addCompetitor(
              { ok: false, error: null, warning: null },
              formData,
            );
            setState(result);
            onDone(result);
            if (result.ok) {
              close();
              return;
            }
            // "Real site, wrong platform" gets a second chance: look for a
            // same-category competitor that actually runs on Shopify, rather
            // than leaving the operator with only a dead end.
            if (result.notShopify) {
              alt.start({ mode: "alternatives", name, url });
            }
          });
        }}
        className="flex flex-wrap items-center gap-2.5"
      >
        <input
          name="name"
          required
          placeholder="Name"
          className="w-44 rounded-xl border border-border bg-surface px-4 py-2.5 text-base focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
        />
        <input
          name="url"
          required
          placeholder="https://store.com"
          className="w-60 rounded-xl border border-border bg-surface px-4 py-2.5 text-base focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent"
        />
        <div className="w-full">
          <ProductScopeFields value={scope} onChange={setScope} />
        </div>
        <button
          type="submit"
          disabled={pending}
          className="rounded-xl bg-solid px-5 py-2.5 text-base font-semibold text-solid-ink transition-all hover:bg-solid-hover hover:shadow-md disabled:opacity-50"
        >
          {pending ? "Verifying store…" : "Add and start first check"}
        </button>
        <button
          type="button"
          onClick={close}
          className="rounded-xl border border-border px-4 py-2.5 text-base font-medium text-ink-muted transition-all hover:border-border-strong hover:text-ink"
        >
          Cancel
        </button>
        {state?.error ? (
          <p role="alert" className="w-full text-base text-sev-critical">
            {state.error}
          </p>
        ) : null}
      </form>

      {alt.state.status === "running" ? (
        <DiscoveryProgress state={alt.state} onStop={alt.stop} />
      ) : null}

      {alt.state.hasSearched || alt.state.suggestions.length > 0 ? (
        alt.state.suggestions.length ? (
          <div>
            <CompetitorPicker
              variant="compact"
              heading="Try one of these instead"
              suggestions={alt.state.suggestions}
              rejected={[]}
              belowThreshold={0}
              hasSearched
              openSlots={openSlots}
              onResolved={(ids, outcome) => {
                alt.remove(ids);
                if (outcome === "added") {
                  onDone({ ok: true, error: null, warning: null });
                  setOpen(false);
                }
              }}
            />
          </div>
        ) : alt.state.status === "idle" ? (
          <p className="text-base text-ink-faint">
            {alt.state.error ?? "No monitorable alternative turned up either. You can keep looking and add one by hand once you find a Shopify store."}
          </p>
        ) : null
      ) : null}
    </div>
  );
}

/** One card in the portfolio grid. Its own component so useLiveSignalConfigs — a hook — can be called per-competitor without breaking the Rules of Hooks inside a .map(). */
function CompetitorCard({
  competitor,
  selected,
  onSelect,
  onToggleActive,
  onOpenRunNow,
  onDelete,
  togglingId,
  runningId,
  queuedAt,
  pipelineLive,
}: {
  competitor: CompetitorRow;
  selected: boolean;
  onSelect: () => void;
  onToggleActive: () => void;
  /** Opens the signal picker (RunNowModal) — Run Now no longer fires directly from the card. */
  onOpenRunNow: () => void;
  onDelete: () => void;
  togglingId: string | null;
  runningId: string | null;
  /** When Run Now was accepted for this competitor and its first run row has not appeared yet. */
  queuedAt: number | null;
  pipelineLive: boolean;
}) {
  const configs = useLiveSignalConfigs(competitor.id, competitor.configs);
  const coverage = signalCoverage(configs, competitor.evidence, competitor.scope_mode);
  const failing = configs.some((c) => isMonitored(c) && c.last_error);
  const run = useLiveScrapeRun(competitor.id, competitor.latestRun);
  const scrapeActive = isRunActive(run);
  // "Starting": queued, and no new run row yet. A row with a different id (running, or
  // a recorded failure) ends it. Remembering which row was latest at the moment of the
  // click is the "adjust state while rendering" pattern, so no effect is needed.
  const [queuedFrom, setQueuedFrom] = useState<{ at: number | null; runId: string | null }>({ at: null, runId: null });
  if (queuedAt !== queuedFrom.at) setQueuedFrom({ at: queuedAt, runId: run?.run_id ?? null });
  const starting = queuedAt !== null && !scrapeActive && (run?.run_id ?? null) === queuedFrom.runId;
  const runPending = runningId === competitor.id || scrapeActive || starting;

  // Next scheduled run countdown — purely derived, ticks live. Null in any case where
  // no schedule will actually fire: paused, automatic checks off, or nothing enabled.
  const cadenceHours = pipelineLive ? automaticCadence(competitor, configs) : null;
  const lastRunAt = run ? new Date(run.started_at).getTime() : null;
  // Mirrors the server's own check in runCompetitorNow(): once live, at most
  // one Run Now per cooldown window, measured from the last row in
  // scrape_runs however it started. Surfaced here so the button says so
  // before the click, rather than erroring after it.
  const cooldownApplies =
    pipelineLive && competitor.active && lastRunAt !== null && !scrapeActive && !isBlockedRun(run?.run_id);
  const cooldownEndsAt =
    cooldownApplies && lastRunAt !== null
      ? lastRunAt + FREE_TIER_RUN_NOW_COOLDOWN_HOURS * 3_600_000
      : null;
  const now = useNow((cadenceHours !== null || cooldownApplies) && !scrapeActive);
  const remainingMs = cadenceHours !== null && now !== null ? nextCheckAt(cadenceHours, now) - now : null;
  const cooldownRemainingMs = cooldownEndsAt !== null && now !== null ? cooldownEndsAt - now : null;
  // Before the clock is known, assume the cooldown still applies rather than briefly
  // offering a Run now that the server would refuse.
  const coolingDown = cooldownEndsAt !== null && (cooldownRemainingMs === null || cooldownRemainingMs > 0);
  const togglePending = togglingId === competitor.id;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onSelect}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
      className={`cursor-pointer rounded-2xl border p-5 text-left shadow-sm transition-all hover:shadow-md ${
        selected
          ? "border-accent bg-accent-wash/40 shadow-md"
          : "border-border bg-surface hover:border-border-strong"
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <span
          aria-hidden
          className="grid size-12 shrink-0 place-items-center rounded-full border border-border bg-surface-sunken text-base font-semibold text-ink-muted"
        >
          {competitor.name.slice(0, 2).toUpperCase()}
        </span>

        <div className="flex items-center gap-1.5">
          {coverage.possible > 0 ? (
            <span
              className="tabular mr-1.5 text-sm font-semibold leading-tight text-ink"
              title={`${coverage.tracked} of ${coverage.possible} signals tracked (${coverage.percent}%)`}
            >
              {coverage.tracked}/{coverage.possible}
              <span className="block text-xs font-normal text-ink-faint">signals</span>
            </span>
          ) : null}
          <button
            type="button"
            disabled={
              scrapeActive
                ? togglePending
                : !competitor.active
                  ? togglePending
                  : runPending || coolingDown
            }
            onClick={(event) => {
              event.stopPropagation();
              // One button, three real states — not three fake ones. Which
              // action a click takes depends on what's actually true right
              // now (a run genuinely in flight, or the competitor genuinely
              // paused), never on a separate "what was last clicked" flag.
              if (scrapeActive) onToggleActive(); // running -> pause
              else if (!competitor.active) onToggleActive(); // paused -> resume
              else onOpenRunNow(); // idle -> open the signal picker
            }}
            title={
              scrapeActive
                ? "A run is in progress. Pause to stop future scheduled runs"
                : !competitor.active
                  ? "Paused. Click to resume monitoring"
                  : coolingDown
                    ? cooldownRemainingMs === null
                      ? "Run now is limited on the free tier"
                      : `Run now is available again in ${formatCountdown(cooldownRemainingMs)}`
                    : "Run now"
            }
            className={`grid size-9 place-items-center rounded-full border transition-all hover:scale-105 disabled:opacity-40 ${
              scrapeActive
                ? "border-transparent bg-sev-critical-wash text-sev-critical"
                : !competitor.active
                  ? "border-border bg-surface-sunken text-ink-faint"
                  : "border-border text-ink hover:border-border-strong"
            }`}
          >
            {runPending ? (
              <span
                aria-hidden
                className="size-3.5 animate-spin rounded-full border-[1.5px] border-current border-t-transparent"
              />
            ) : scrapeActive ? (
              <PauseIcon />
            ) : (
              <RunIcon />
            )}
            <span className="sr-only">
              {scrapeActive
                ? "Pause monitoring"
                : !competitor.active
                  ? "Resume monitoring"
                  : coolingDown
                    ? "Run now is unavailable during the cooldown"
                    : "Run now"}
            </span>
          </button>

          <button
            type="button"
            onClick={(event) => {
              event.stopPropagation();
              onDelete();
            }}
            title="Delete competitor"
            className="grid size-9 place-items-center rounded-full border border-border text-ink-muted transition-all hover:border-sev-critical hover:text-sev-critical"
          >
            <TrashIcon />
            <span className="sr-only">Delete competitor</span>
          </button>
        </div>
      </div>

      <p className="mt-4 text-lg font-semibold text-ink">{competitor.name}</p>
      <p className="truncate text-sm text-ink-faint">{competitor.domain}</p>
      <div className="mt-2 flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
        <RunProgress run={run} starting={starting} />

        <div className="ml-auto text-right text-sm text-ink-faint">
          {!scrapeActive && remainingMs !== null ? (
            <p>
              Next check in{" "}
              <span className="tabular font-medium text-ink-muted">{formatCountdown(remainingMs)}</span>
            </p>
          ) : null}
          {competitor.active && !competitor.auto_check ? <p>Automatic checks off</p> : null}
          {coolingDown && cooldownRemainingMs !== null ? (
            <p className="mt-0.5">
              Run now again in{" "}
              <span className="tabular font-medium text-ink-muted">{formatCountdown(cooldownRemainingMs)}</span>
            </p>
          ) : null}
        </div>
      </div>

      <p className="mt-1.5 text-sm font-medium text-ink">
        <ProductScopeStatus competitor={competitor} run={run} />
      </p>

      {run?.collected && !starting ? (
        <p className="mt-1.5 text-sm text-ink-muted" title="What the last run collected from this store">
          Collected: {describeRunSummary(run.collected, (amount, currency) => formatPrice(amount, currency) ?? String(amount))}
        </p>
      ) : null}

      <div className="mt-3.5 flex flex-wrap gap-1.5">
        {configs
          .filter((c) => isReported(c, competitor))
          .map((c) => (
            <Link
              key={c.signal_type}
              href={`/alerts?competitor=${encodeURIComponent(competitor.name)}&signal=${c.signal_type}`}
              onClick={(event) => event.stopPropagation()}
              title={`See ${SIGNAL_TYPE_LABELS[c.signal_type]} alerts for ${competitor.name}`}
              className="transition-transform hover:scale-105"
            >
              <SignalTag type={c.signal_type} badge className="text-xs" />
            </Link>
          ))}
      </div>

      <div className="mt-4 rounded-xl bg-surface-sunken px-4 py-3">
        <p className="eyebrow">Latest change</p>
        {competitor.latest ? (
          <>
            <p className="mt-1.5 line-clamp-2 text-base font-medium text-ink">
              {tidyText(competitor.latest.summary)}
            </p>
            <TimeAgo
              iso={competitor.latest.created_at}
              className="mt-1 block text-sm text-ink-faint"
            />
          </>
        ) : (
          <p className="mt-1.5 text-base text-ink-faint">Nothing collected yet</p>
        )}
      </div>

      {failing ? (
        <p className="mt-4 flex items-center gap-2 text-sm font-medium text-sev-critical">
          <span aria-hidden className="size-1.5 rounded-full bg-sev-critical" />
          Needs attention
        </p>
      ) : null}
      {coverage.unsupported.length > 0 ? (
        <p className={`${failing ? "mt-1" : "mt-4"} text-sm text-ink-faint`}>
          {coverage.unsupported.map((u) => u.note).join(". ")}
        </p>
      ) : coverage.off.length > 0 ? (
        <p className={`${failing ? "mt-1" : "mt-4"} text-sm text-ink-faint`}>
          Not tracking {coverage.off.map((signal) => SIGNAL_TYPE_LABELS[signal].toLowerCase()).join(", ")}
        </p>
      ) : null}
    </div>
  );
}

/**
 * The picker Run Now opens before it enqueues anything. Only enabled, live
 * signals are offered — a coming_soon or disabled signal produces nothing
 * from a scrape regardless of whether it's "selected". Deliberately not
 * offered on "Run in 2 min", which always previews the full schedule.
 */
function RunNowModal({
  competitor,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  competitor: CompetitorRow;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (signalTypes: SignalType[]) => void;
}) {
  const selectable = useMemo(
    () => competitor.configs.filter((c) => isReported(c, competitor)),
    [competitor],
  );
  const [selected, setSelected] = useState<Set<SignalType>>(
    () => new Set(selectable.map((c) => c.signal_type)),
  );

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  const toggle = (type: SignalType) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="run-now-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 shadow-lg"
      >
        <h2 id="run-now-title" className="text-xl font-bold text-ink">
          Run now for {competitor.name}
        </h2>
        <p className="mt-2 text-base text-ink-muted">
          Choose which signals to check for on this run.
        </p>

        {error ? (
          <p
            role="status"
            className="mt-4 rounded-lg bg-sev-high-wash px-3 py-2 text-base text-sev-high"
          >
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex flex-col gap-2">
          {selectable.length === 0 ? (
            <p className="text-sm text-ink-faint">
              No signals are enabled for this competitor yet. Enable one in Manage monitoring
              first.
            </p>
          ) : (
            selectable.map((c) => (
              <label
                key={c.signal_type}
                className="flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2.5 transition-colors hover:bg-surface-sunken"
              >
                <input
                  type="checkbox"
                  checked={selected.has(c.signal_type)}
                  onChange={() => toggle(c.signal_type)}
                  className="size-4 rounded border-border-strong accent-accent"
                />
                <SignalIcon type={c.signal_type} className="size-4 text-ink-muted" />
                <span className="text-base font-medium text-ink">
                  {SIGNAL_TYPE_LABELS[c.signal_type]}
                </span>
              </label>
            ))
          )}
        </div>

        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            disabled={pending}
            onClick={onCancel}
            className="rounded-xl border border-border px-4 py-2.5 text-base font-medium text-ink-muted transition-all hover:border-border-strong hover:text-ink disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={pending || selected.size === 0}
            onClick={() => onConfirm([...selected])}
            className="rounded-xl bg-solid px-4 py-2.5 text-base font-semibold text-solid-ink transition-all hover:bg-solid-hover hover:shadow-md disabled:opacity-50"
          >
            {pending
              ? "Starting…"
              : `Run ${selected.size === selectable.length ? "all" : selected.size}`}
          </button>
        </div>
      </div>
    </div>
  );
}

function DeleteConfirmModal({
  competitor,
  deleting,
  onCancel,
  onConfirm,
}: {
  competitor: CompetitorRow;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onCancel();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4"
      onClick={onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-competitor-title"
        onClick={(event) => event.stopPropagation()}
        className="w-full max-w-sm rounded-2xl border border-border bg-surface p-6 shadow-lg"
      >
        <h2 id="delete-competitor-title" className="text-xl font-bold text-ink">
          Delete {competitor.name}?
        </h2>
        <p className="mt-2 text-base text-ink-muted">
          This stops monitoring and removes it from your list for good. Its past alerts are kept.
        </p>
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="rounded-xl border border-border px-4 py-2.5 text-base font-medium text-ink-muted transition-all hover:border-border-strong hover:text-ink disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="rounded-xl bg-sev-critical px-4 py-2.5 text-base font-semibold text-white transition-all hover:opacity-90 hover:shadow-md disabled:opacity-50"
          >
            {deleting ? "Deleting…" : "Delete for good"}
          </button>
        </div>
      </div>
    </div>
  );
}

export function Monitoring({
  competitors,
  maxCompetitors,
  pipelineLive,
  now,
}: {
  competitors: CompetitorRow[];
  /** What this brand may follow at once (supabase/36). */
  maxCompetitors: number;
  pipelineLive: boolean;
  /** Request time from the server, the reference point for the graph range. */
  now: number;
}) {
  const [selectedId, setSelectedId] = useState<string | null>(
    competitors[0]?.id ?? null,
  );
  // Twenty-one toggles is a configuration screen, not a monitoring overview.
  // The contract collapses to a summary until the operator says they want to
  // change something.
  const [managing, setManaging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const [runningId, setRunningId] = useState<string | null>(null);
  // Competitors whose Run Now was accepted, by when. Cleared when their first run row
  // shows up (the card notices), or after two minutes if it never does.
  const [queued, setQueued] = useState<Record<string, number>>({});
  const [deleting, startDeleteTransition] = useTransition();
  // A single click can't delete — see DeleteConfirmModal. Tracked by id so
  // switching competitors without confirming can't leave a stale modal armed
  // against the wrong one.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  // Run Now opens a signal picker rather than firing immediately — tracked
  // the same way as confirmDeleteId, by id, so it can't stay armed against
  // the wrong competitor.
  const [runNowModalId, setRunNowModalId] = useState<string | null>(null);
  const [confirmingRun, startRunConfirmTransition] = useTransition();

  const selected =
    competitors.find((c) => c.id === selectedId) ?? competitors[0] ?? null;

  // Always called, never conditionally — Rules of Hooks. A competitorId of
  // "" with no matching rows is a harmless no-op subscription when nothing
  // is selected (competitors is empty).
  const selectedConfigs = useLiveSignalConfigs(selected?.id ?? "", selected?.configs ?? []);

  const totals = useMemo(() => {
    const configs = competitors.flatMap((c) => c.configs);
    return {
      active: competitors.flatMap((c) => c.configs.filter((config) => isReported(config, c))).length,
      failing: configs.filter((c) => isMonitored(c) && c.last_error).length,
      monitored: competitors.filter((c) => c.active).length,
    };
  }, [competitors]);

  const handle = (result: CompetitorActionState) => {
    setNotice(result.error ?? result.warning ?? null);
  };

  const toggleActive = (competitor: CompetitorRow) => {
    setTogglingId(competitor.id);
    startTransition(async () => {
      handle(await setCompetitorActive(competitor.id, !competitor.active));
      setTogglingId(null);
    });
  };

  // Show "Starting the check…" on a card until its first run row arrives.
  const markQueued = (competitorId: string) => {
    const at = Date.now();
    setQueued((prev) => ({ ...prev, [competitorId]: at }));
    setTimeout(
      () =>
        setQueued((prev) => {
          if (prev[competitorId] !== at) return prev;
          return Object.fromEntries(Object.entries(prev).filter(([id]) => id !== competitorId));
        }),
      120_000,
    );
  };

  const runNow = (competitorId: string, signalTypes: SignalType[]) => {
    setRunningId(competitorId);
    startRunConfirmTransition(async () => {
      const result = await runCompetitorNow(competitorId, signalTypes);
      handle(result);
      setRunningId(null);
      if (result.ok) {
        setRunNowModalId(null);
        markQueued(competitorId);
      }
    });
  };


  const competitorToDelete = competitors.find((c) => c.id === confirmDeleteId) ?? null;
  const competitorForRunNow = competitors.find((c) => c.id === runNowModalId) ?? null;

  return (
    <div className="flex flex-col gap-6 px-8">
      <Panel className="p-6">
        <PanelHeading
          eyebrow="Monitoring portfolio"
          title={`${totals.monitored} active ${totals.monitored === 1 ? "competitor" : "competitors"}`}
          description="Pick a competitor below to manage its products and signals."
          aside={
            <div className="flex min-w-0 flex-wrap items-center gap-8">
              {[
                ["Active signals", totals.active],
                ["Failing", totals.failing],
              ].map(([label, value]) => (
                <div key={label as string}>
                  <p className="eyebrow">{label}</p>
                  <p className="tabular mt-1 text-2xl font-bold text-ink">
                    {value}
                  </p>
                </div>
              ))}
              <AddCompetitor
                onDone={(result) => {
                  handle(result);
                  if (result.startedId) markQueued(result.startedId);
                }}
                openSlots={Math.max(0, maxCompetitors - competitors.length)}
              />
            </div>
          }
        />

        {notice ? (
          <p
            role="status"
            className="mt-4 rounded-lg bg-sev-high-wash px-3 py-2 text-base text-sev-high"
          >
            {notice}
          </p>
        ) : null}
      </Panel>

      {selected ? (
        <Panel className="p-6">
          <PanelHeading
            eyebrow="Monitoring signals"
            title={selected.name}
            description={(() => {
              const coverage = signalCoverage(selectedConfigs, selected.evidence, selected.scope_mode);
              return coverage.possible === 0
                ? "This store can't be tracked for any signal."
                : `${coverage.tracked}/${coverage.possible} signals tracked for this store (${coverage.percent}%).`;
            })()}
            aside={
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setManaging((open) => !open)}
                  className="rounded-xl border border-border px-4 py-2.5 text-base font-semibold text-ink-muted transition-all hover:border-border-strong hover:text-ink hover:shadow-sm"
                >
                  {managing ? "Done" : "Manage monitoring"}
                </button>
                <Link
                  href={`/intelligence`}
                  className="rounded-xl bg-solid px-4 py-2.5 text-base font-semibold text-solid-ink transition-all hover:bg-solid-hover hover:shadow-md"
                >
                  Open intelligence
                </Link>
              </div>
            }
          />

          {/* Which competitor "Manage monitoring" applies to — an explicit
              choice, not just whatever card was last clicked below. */}
          {competitors.length > 1 ? (
            <div className="mt-4 flex flex-wrap gap-2">
              {competitors.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSelectedId(c.id)}
                  className={`rounded-full px-3.5 py-1.5 text-sm font-semibold transition-all ${
                    c.id === selected.id
                      ? "bg-solid text-solid-ink"
                      : "border border-border text-ink-muted hover:border-border-strong hover:text-ink"
                  }`}
                >
                  {c.name}
                </button>
              ))}
            </div>
          ) : null}

          {!managing ? (
            <div className="mt-5 flex flex-wrap gap-2">
              {selectedConfigs
                .filter((c) => isReported(c, selected))
                .map((c) => (
                  <Link
                    key={c.signal_type}
                    href={`/alerts?competitor=${encodeURIComponent(selected.name)}&signal=${c.signal_type}`}
                    title={`See ${SIGNAL_TYPE_LABELS[c.signal_type]} alerts for ${selected.name}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-border bg-surface-sunken px-3 py-2 transition-colors hover:border-border-strong"
                  >
                    <SignalTag
                      type={c.signal_type}
                      className="text-base font-medium"
                    />
                    {selected.auto_check ? (
                      <span className="text-sm text-ink-faint">
                        {cadenceLabel(Math.max(c.frequency_hours, FASTEST_CHECK_HOURS))}
                      </span>
                    ) : null}
                  </Link>
                ))}
              {SIGNAL_TYPES.filter((t) => !isSignalLive(t)).map((t) => (
                <span
                  key={t}
                  className="hatched inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-base text-ink-faint"
                >
                  {SIGNAL_TYPE_LABELS[t]}
                  <span className="text-sm">coming soon</span>
                </span>
              ))}
            </div>
          ) : null}

          {!managing ? <ActivityChart key={selected.id} competitor={selected.name} alerts={selected.history} now={now} autoCheck={selected.auto_check} /> : null}

          {managing ? (
            <div className="mt-5">
              <ProductScopeEditor
                key={`${selected.id}-${selected.scope_version}`}
                competitor={selected}
                onSaved={handle}
              />
              <AutomaticChecks
                key={`auto-${selected.id}`}
                competitor={selected}
                configs={selectedConfigs}
                onChanged={handle}
              />
            </div>
          ) : null}

          <div
            className={`mt-5 grid gap-4 lg:grid-cols-3 ${managing ? "" : "hidden"}`}
          >
            {GROUPS.map((group) => (
              <div
                key={group.label}
                className="rounded-xl border border-border p-5"
              >
                <p className="eyebrow">{group.label}</p>
                <div className="mt-3.5 flex flex-col gap-2.5">
                  {group.signals.map((signal) => (
                    <SignalRow
                      key={signal}
                      competitorId={selected.id}
                      signal={signal}
                      config={selectedConfigs.find(
                        (c) => c.signal_type === signal,
                      )}
                      onChanged={handle}
                      autoCheck={selected.auto_check}
                      note={scopeGap(signal, selected.scope_mode) ? `${scopeGap(signal, selected.scope_mode)}.` : undefined}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Panel>
      ) : null}

      <Panel className="p-6">
        <PanelHeading eyebrow="Competitors" title="Your portfolio" />

        {competitors.length === 0 ? (
          <p className="mt-6 rounded-xl border border-dashed border-border-strong p-8 text-base text-ink-muted">
            No competitors yet. Add one to start collecting changes.
          </p>
        ) : (
          <div className="mt-6 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {competitors.map((competitor) => (
              <CompetitorCard
                key={competitor.id}
                competitor={competitor}
                selected={selected?.id === competitor.id}
                onSelect={() => setSelectedId(competitor.id)}
                onToggleActive={() => toggleActive(competitor)}
                onOpenRunNow={() => {
                  setNotice(null);
                  setRunNowModalId(competitor.id);
                }}
                onDelete={() => setConfirmDeleteId(competitor.id)}
                togglingId={togglingId}
                runningId={runningId}
                queuedAt={queued[competitor.id] ?? null}
                pipelineLive={pipelineLive}
              />
            ))}
          </div>
        )}
      </Panel>

      {competitorForRunNow ? (
        <RunNowModal
          competitor={competitorForRunNow}
          pending={confirmingRun}
          error={notice}
          onCancel={() => setRunNowModalId(null)}
          onConfirm={(signalTypes) => runNow(competitorForRunNow.id, signalTypes)}
        />
      ) : null}

      {competitorToDelete ? (
        <DeleteConfirmModal
          competitor={competitorToDelete}
          deleting={deleting}
          onCancel={() => setConfirmDeleteId(null)}
          onConfirm={() =>
            startDeleteTransition(async () => {
              const result = await deleteCompetitor(competitorToDelete.id);
              handle(result);
              if (result.ok) {
                setConfirmDeleteId(null);
                if (selectedId === competitorToDelete.id) setSelectedId(null);
              }
            })
          }
        />
      ) : null}
    </div>
  );
}
