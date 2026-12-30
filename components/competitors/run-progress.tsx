import { isRunActive } from "@/components/competitors/use-live-competitor";
import { TimeAgo } from "@/components/time-ago";
import { ProgressRing } from "@/components/ui/progress-ring";
import { isBlockedRun } from "@/lib/scrape-runs";
import { tidyText } from "@/lib/tidy-text";
import type { ScrapeRun } from "@/lib/types/database";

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

/** Purely presentational now — see useLiveScrapeRun for where `run` comes from. */
export function RunProgress({ run, starting = false }: { run: ScrapeRun | null; starting?: boolean }) {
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

export function formatCountdown(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(remainingMs / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}:${seconds.toString().padStart(2, "0")}`;
}
