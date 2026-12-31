import { TimeAgo } from "@/components/time-ago";
import { ProgressRing } from "@/components/ui/progress-ring";
import { isBlockedRun } from "@/lib/scrape-runs";
import { tidyText } from "@/lib/tidy-text";
import type { ScrapeRun } from "@/lib/types/database";

/** Apify reports no progress while it works, so these are stages and not a measurement. */
const STAGE: Record<"running" | "processing", { label: string; percent: number }> = {
  running: { label: "Reading their store", percent: 35 },
  processing: { label: "Working out what changed", percent: 70 },
};

/** Apify's own word for what went wrong, where it had one (supabase/18), in plainer ones. */
const FAILURE: Record<string, string> = {
  "TIMED-OUT": "The last check took too long",
  ABORTED: "The last check was stopped",
  UNREACHABLE: "The last check lost its connection",
  HUNG: "The last check stalled",
};

/** Where the newest check stands: on its way, working, done or failed. */
export function RunProgress({ run, starting = false }: { run: ScrapeRun | null; starting?: boolean }) {
  // Accepted, but the worker has not written its first row yet. Say so at once.
  if (starting) return <Working label="Starting the check…" percent={5} />;
  if (!run) return <p>Not checked yet.</p>;
  if (run.status === "running" || run.status === "processing") return <Working {...STAGE[run.status]} />;

  if (run.status === "succeeded") {
    return (
      <p>
        Checked <TimeAgo iso={run.updated_at} />.
      </p>
    );
  }
  // Refused before anything was started or paid for, which is different from a check that failed.
  const what = isBlockedRun(run.run_id) ? "This store couldn't be checked" : (FAILURE[run.apify_status ?? ""] ?? "The last check failed");
  return (
    <p className="font-medium text-red-ink">
      {what}
      {run.error ? `: ${tidyText(run.error)}` : "."}{" "}
      <TimeAgo iso={run.updated_at} className="font-normal text-ink-muted" />
    </p>
  );
}

const Working = ({ label, percent }: { label: string; percent: number }) => (
  <div role="status" className="flex items-center gap-3">
    <ProgressRing percent={percent} size={36} spinning label={`${label}, ${percent}%`} />
    <span className="font-medium">{label}</span>
  </div>
);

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
