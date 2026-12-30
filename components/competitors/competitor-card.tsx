"use client";

import Link from "next/link";
import { useState } from "react";

import { PauseIcon, RunIcon, TrashIcon } from "@/components/competitors/icons";
import { ProductScopeStatus } from "@/components/competitors/product-scope";
import { RunProgress, formatCountdown } from "@/components/competitors/run-progress";
import type { CompetitorRow } from "@/components/competitors/shared";
import { isRunActive, useLiveScrapeRun, useLiveSignalConfigs, useNow } from "@/components/competitors/use-live-competitor";
import { TimeAgo } from "@/components/time-ago";
import { SignalTag } from "@/components/ui/chips";
import { formatPrice } from "@/lib/format";
import { describeRunSummary } from "@/lib/pipeline/run-summary";
import { automaticCadence, nextCheckAt } from "@/lib/scheduling";
import { isBlockedRun } from "@/lib/scrape-runs";
import { isReported, signalCoverage } from "@/lib/signal-coverage";
import { SIGNAL_TYPE_LABELS, isMonitored } from "@/lib/signals";
import { tidyText } from "@/lib/tidy-text";
import { RUN_NOW_COOLDOWN_HOURS } from "@/lib/quotas";

/** One card in the portfolio grid. Its own component so useLiveSignalConfigs — a hook — can be called per-competitor without breaking the Rules of Hooks inside a .map(). */
export function CompetitorCard({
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
  /** Opens the signal picker (RunNowDialog) — Run Now no longer fires directly from the card. */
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
      ? lastRunAt + RUN_NOW_COOLDOWN_HOURS * 3_600_000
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
      className={`relative rounded-xl border p-5 text-left shadow-[var(--shadow-card)] transition-colors ${
        selected
          ? "border-accent bg-accent-wash/40"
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

        <div className="relative z-10 flex items-center gap-1.5">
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
            onClick={() => {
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
                      ? `Run now works once every ${RUN_NOW_COOLDOWN_HOURS} hours`
                      : `Run now is available again in ${formatCountdown(cooldownRemainingMs)}`
                    : "Run now"
            }
            className={`grid size-9 place-items-center rounded-full border transition-colors disabled:opacity-40 ${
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
            onClick={onDelete}
            title="Delete competitor"
            className="grid size-9 place-items-center rounded-full border border-border text-ink-muted transition-colors hover:border-sev-critical hover:text-sev-critical"
          >
            <TrashIcon />
            <span className="sr-only">Delete competitor</span>
          </button>
        </div>
      </div>

      {/* The whole card selects it. The button is the name, stretched over the card, so the
          controls on top of it stay buttons and links of their own. */}
      <button
        type="button"
        aria-pressed={selected}
        onClick={onSelect}
        className="mt-4 block max-w-full truncate text-left text-lg font-semibold text-ink after:absolute after:inset-0 after:rounded-xl"
      >
        {competitor.name}
      </button>
      <p className="truncate text-sm text-ink-faint">{competitor.domain}</p>
      <div className="mt-2 flex flex-col gap-y-1">
        <RunProgress run={run} starting={starting} />

        <div className="text-sm text-ink-muted">
          {!scrapeActive && remainingMs !== null ? (
            <p>
              Next check in{" "}
              <span className="tabular font-medium text-ink">{formatCountdown(remainingMs)}</span>
            </p>
          ) : null}
          {competitor.active && !competitor.auto_check ? <p>Automatic checks off</p> : null}
          {coolingDown && cooldownRemainingMs !== null ? (
            <p className="mt-0.5">
              Run now again in{" "}
              <span className="tabular font-medium text-ink">{formatCountdown(cooldownRemainingMs)}</span>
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
              title={`See ${SIGNAL_TYPE_LABELS[c.signal_type]} alerts for ${competitor.name}`}
              className="relative z-10"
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
