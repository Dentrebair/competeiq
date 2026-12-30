import Link from "next/link";

import { Panel } from "@/components/page-header";
import { TimeAgo } from "@/components/time-ago";
import { buttonClass } from "@/components/ui/button";
import { isReported } from "@/lib/signal-coverage";
import { SIGNAL_TYPES, isSignalLive } from "@/lib/signals";
import { scopeGap } from "@/lib/monitoring-scope";
import type { Competitor, SignalConfig } from "@/lib/types/database";

/**
 * Whether collecting is working. A monitor that has quietly stopped is the failure that makes
 * an empty list a lie. Whether messages are getting through is shown in Store setup instead.
 */
export function CollectionHealth({
  configs,
  competitors,
}: {
  configs: SignalConfig[];
  competitors: Competitor[];
}) {
  // Counting anything else as watched would report coverage that does not exist.
  const byId = new Map(competitors.map((competitor) => [competitor.id, competitor]));
  const active = configs.filter((config) => {
    const competitor = byId.get(config.competitor_id);
    return competitor !== undefined && isReported(config, competitor);
  });
  const failing = active.filter((config) => Boolean(config.last_error));
  const possible = competitors.reduce(
    (total, { scope_mode }) => total + SIGNAL_TYPES.filter((type) => isSignalLive(type) && !scopeGap(type, scope_mode)).length,
    0,
  );

  const lastRun = active
    .map((config) => config.last_run_at)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);

  const healthy = failing.length === 0;

  return (
    <Panel className="flex flex-wrap items-center gap-x-8 gap-y-4 px-5 py-4">
      <div className="flex min-w-0 items-center gap-3">
        <span
          aria-hidden
          className={`grid size-10 shrink-0 place-items-center rounded-full ${
            healthy ? "bg-sev-low-wash text-sev-low" : "bg-sev-high-wash text-sev-high"
          }`}
        >
          <svg viewBox="0 0 18 18" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="9" cy="9" r="6.5" />
            <circle cx="9" cy="9" r="2.4" />
          </svg>
        </span>
        <div className="min-w-0">
          <p className="eyebrow">Monitoring</p>
          <p className="mt-0.5 text-base font-semibold text-ink">
            {!lastRun
              ? "Waiting for the first check"
              : healthy
              ? "Checks are working"
              : `${failing.length} of ${active.length} signals failed at the last check`}
          </p>
          <p className="mt-0.5 text-sm text-ink-faint">
            {lastRun ? (
              <>
                Last check <TimeAgo iso={lastRun} />
              </>
            ) : (
              "Alerts start once a check has something to compare with"
            )}
          </p>
        </div>
      </div>

      <dl className="flex flex-wrap gap-x-8 gap-y-3">
        {[
          ["Competitors", competitors.length],
          ["Signals on", active.length],
          ...(possible > active.length ? [["Signals off", possible - active.length]] : []),
        ].map(([label, value]) => (
          <div key={label as string}>
            <dt className="eyebrow">{label}</dt>
            <dd className="tabular mt-1 text-xl font-semibold text-ink">{value}</dd>
          </div>
        ))}
      </dl>

      <Link href="/competitors" className={`sm:ml-auto ${buttonClass({ variant: "outline" })}`}>
        Manage signals
      </Link>
    </Panel>
  );
}
