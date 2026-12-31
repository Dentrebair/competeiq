"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { runCompetitorNow, setCompetitorActive, type CompetitorActionState } from "@/app/actions/competitors";
import { ActivityChart } from "@/components/competitors/activity-chart";
import { CompetitorSettings } from "@/components/competitors/competitor-settings";
import { ProductScopeStatus } from "@/components/competitors/product-scope";
import { RunProgress, formatCountdown } from "@/components/competitors/run-progress";
import { watchedInWords, type CompetitorRow } from "@/components/competitors/shared";
import { isRunActive, useLiveScrapeRun, useLiveSignalConfigs, useNow, useStarting } from "@/components/competitors/use-live-competitor";
import { Panel } from "@/components/page-header";
import { TimeAgo } from "@/components/time-ago";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { SeverityChip, SignalTile } from "@/components/ui/chips";
import { Chevron } from "@/components/ui/field";
import { Fold } from "@/components/ui/fold";
import { Notice } from "@/components/ui/notice";
import { alertTitle } from "@/lib/alert-title";
import { RUN_NOW_COOLDOWN_HOURS } from "@/lib/quotas";
import { automaticCadence, nextCheckAt } from "@/lib/scheduling";
import { isBlockedRun } from "@/lib/scrape-runs";
import { isReported } from "@/lib/signal-coverage";
import { isMonitored } from "@/lib/signals";
import { tidyText } from "@/lib/tidy-text";
import { webAddress } from "@/lib/web-address";

/** One competitor: how it is being watched, the latest it did, and a check on demand. The rest is folded. */
export function CompetitorCard({
  competitor,
  addedAt,
  pipelineLive,
  now: pageTime,
}: {
  competitor: CompetitorRow;
  /** When it was added on this page, so its first check shows as starting straight away. */
  addedAt: number | null;
  pipelineLive: boolean;
  /** Request time from the server, the reference point for the change history. */
  now: number;
}) {
  const configs = useLiveSignalConfigs(competitor.id, competitor.configs);
  const run = useLiveScrapeRun(competitor.id, competitor.latestRun);
  const checking = isRunActive(run);
  const { starting, begin, cancel } = useStarting(run, addedAt);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const report = (result: CompetitorActionState) => setProblem(result.error ?? result.warning ?? null);
  const watched = configs.filter((config) => isReported(config, competitor)).map(({ signal_type }) => signal_type);

  // The same rule the server applies: one press per window, counted from the last run however it started.
  const waits = pipelineLive && competitor.active && run !== null && !checking && !isBlockedRun(run.run_id);
  const cadence = pipelineLive ? automaticCadence(competitor, configs) : null;
  const now = useNow((waits || cadence !== null) && !checking);
  const waitMs = waits ? (now === null ? null : new Date(run.started_at).getTime() + RUN_NOW_COOLDOWN_HOURS * 3_600_000 - now) : 0;
  // Until the clock is known, assume it still has to wait rather than offer a press the server would refuse.
  const mustWait = waitMs === null || waitMs > 0;
  const nextMs = cadence !== null && now !== null ? nextCheckAt(cadence, now) - now : null;
  const busy = checking || starting || pending;

  const runNow = () => {
    begin();
    startTransition(async () => {
      const result = await runCompetitorNow(competitor.id, watched);
      report(result);
      if (!result.ok) cancel();
    });
  };
  const resume = () => startTransition(async () => report(await setCompetitorActive(competitor.id, true)));

  // One that is already said by the run itself is not repeated.
  const failure = configs.find((config) => isMonitored(config) && config.last_error && config.last_error !== run?.error)?.last_error;
  const site = webAddress(competitor.url);
  const latest = competitor.latest;

  return (
    <Panel aria-label={competitor.name} className="px-5 pt-5 sm:px-6 sm:pt-6">
      <div className="flex flex-wrap items-center gap-4">
        <Avatar name={competitor.name} className="size-10 text-sm" />
        <div className="min-w-0 flex-1 basis-44">
          <h2 className="text-xl font-bold leading-tight text-ink">{competitor.name}</h2>
          {site ? (
            <a href={site} target="_blank" rel="noopener noreferrer" className="break-all text-base text-ink-muted underline-offset-4 hover:text-accent hover:underline">
              {competitor.domain}
            </a>
          ) : (
            <p className="text-base text-ink-muted">{competitor.domain}</p>
          )}
        </div>
        <div className="max-sm:w-full sm:text-right">
          {competitor.active ? (
            <Button tone="green" icon={busy ? undefined : "play"} onClick={runNow} disabled={busy || mustWait || watched.length === 0} className="max-sm:w-full">
              {busy ? "Checking…" : "Run now"}
            </Button>
          ) : (
            <Button onClick={resume} disabled={pending} className="max-sm:w-full">
              {pending ? "Resuming…" : "Resume"}
            </Button>
          )}
          {competitor.active && !busy && waitMs !== null && waitMs > 0 ? (
            <p className="tabular mt-1.5 text-sm text-ink-muted max-sm:text-center">Again in {formatCountdown(waitMs)}</p>
          ) : null}
        </div>
      </div>

      <div className="mt-5 flex flex-col gap-1.5 text-base text-ink">
        {competitor.active ? <RunProgress run={run} starting={starting} /> : <p className="font-medium">Paused. Nothing is checked until you resume.</p>}
        {watched.length ? (
          <p>
            Watching {watchedInWords(watched)}. <ProductScopeStatus competitor={competitor} run={run} />
          </p>
        ) : (
          <p>Nothing is being watched. Switch something on in Settings.</p>
        )}
        {nextMs !== null && !busy ? <p className="tabular text-ink-muted">Next automatic check in {formatCountdown(nextMs)}.</p> : null}
      </div>
      {failure ? <Notice className="mt-4">Part of the last check failed: {tidyText(failure)}</Notice> : null}
      {problem ? (
        <Notice tone="warning" className="mt-4">
          {problem}
        </Notice>
      ) : null}

      {latest ? (
        <Link href={`/alerts?alert=${latest.id}`} className="mt-4 flex items-center gap-3 rounded-xl bg-surface-sunken px-4 py-3 transition-colors hover:bg-fill">
          <SignalTile type={latest.signal_type} className="size-8 rounded-lg" />
          <span className="min-w-0 flex-1">
            <span className="block text-sm text-ink-muted">
              Latest change · <TimeAgo iso={latest.created_at} />
            </span>
            <span className="line-clamp-2 text-base font-semibold text-ink">{alertTitle(latest)}</span>
          </span>
          <SeverityChip severity={latest.severity} aiAvailable={latest.ai_available} className="max-sm:hidden" />
          <Chevron className="size-4 shrink-0 -rotate-90 text-ink-faint" />
        </Link>
      ) : null}

      <div className="mt-5">
        <Fold title="Settings" icon="gear" hue="slate" hint={competitor.auto_check ? "Automatic checks on" : "Automatic checks off"}>
          <CompetitorSettings competitor={competitor} configs={configs} onChanged={report} />
        </Fold>
        {competitor.history.length ? (
          <Fold title="Change history" icon="clock" hue="sky" hint={`${competitor.history.length} recorded`}>
            <ActivityChart competitor={competitor.name} alerts={competitor.history} now={pageTime} autoCheck={competitor.auto_check} />
          </Fold>
        ) : null}
      </div>
    </Panel>
  );
}
