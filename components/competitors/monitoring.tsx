"use client";

import Link from "next/link";
import { useMemo, useState, useTransition } from "react";

import { deleteCompetitor, runCompetitorNow, setCompetitorActive, type CompetitorActionState } from "@/app/actions/competitors";
import { ActivityChart } from "@/components/competitors/activity-chart";
import { AddCompetitor } from "@/components/competitors/add-competitor";
import { CompetitorCard } from "@/components/competitors/competitor-card";
import { DeleteDialog, RunNowDialog } from "@/components/competitors/dialogs";
import { AutomaticChecks, FacebookPage, SignalRow } from "@/components/competitors/monitoring-settings";
import { ProductScopeEditor } from "@/components/competitors/product-scope";
import { GROUPS, cadenceLabel, type CompetitorRow } from "@/components/competitors/shared";
import { useLiveSignalConfigs } from "@/components/competitors/use-live-competitor";
import { PageBody, Panel, PanelHeading } from "@/components/page-header";
import { Button, buttonClass } from "@/components/ui/button";
import { SignalTag } from "@/components/ui/chips";
import { ChoiceChip, ChoiceGroup } from "@/components/ui/choice-chip";
import { Notice } from "@/components/ui/notice";
import { scopeGap } from "@/lib/monitoring-scope";
import { isReported, signalCoverage } from "@/lib/signal-coverage";
import { SIGNAL_TYPES, SIGNAL_TYPE_LABELS, isMonitored, isSignalLive, type SignalType } from "@/lib/signals";
import { AUTOMATIC_CHECK_HOURS } from "@/lib/quotas";

/**
 * Who is monitored, and how often.
 *
 * A signal with no row in `signal_configs` is shown as *not collected in this version* rather
 * than hidden. Coverage the operator cannot see is coverage they will assume they have.
 */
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
  // A single click can't delete — see DeleteDialog. Tracked by id so
  // switching competitors without confirming can't leave a stale dialog armed
  // against the wrong one.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  // Run Now opens a signal picker rather than firing immediately — tracked
  // the same way as confirmDeleteId, by id, so it can't stay armed against
  // the wrong competitor.
  const [runNowId, setRunNowId] = useState<string | null>(null);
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
        setRunNowId(null);
        markQueued(competitorId);
      }
    });
  };

  const competitorToDelete = competitors.find((c) => c.id === confirmDeleteId) ?? null;
  const competitorForRunNow = competitors.find((c) => c.id === runNowId) ?? null;

  return (
    <PageBody>
      <Panel className="p-5 sm:p-6">
        <PanelHeading
          eyebrow="Monitoring portfolio"
          title={`${totals.monitored} active ${totals.monitored === 1 ? "competitor" : "competitors"}`}
          description={competitors.length ? "Pick a competitor below to manage its products and signals." : "Add the first store you want to watch, and choose how many of its products."}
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
          <Notice tone="warning" className="mt-4">
            {notice}
          </Notice>
        ) : null}
      </Panel>

      {selected ? (
        <Panel className="p-5 sm:p-6">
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
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="outline" aria-expanded={managing} onClick={() => setManaging((open) => !open)}>
                  {managing ? "Done" : "Manage monitoring"}
                </Button>
                <Link href="/intelligence" className={buttonClass()}>
                  Open intelligence
                </Link>
              </div>
            }
          />

          {/* Which competitor "Manage monitoring" applies to — an explicit
              choice, not just whatever card was last clicked below. */}
          {competitors.length > 1 ? (
            <ChoiceGroup label="Which competitor" className="mt-4">
              {competitors.map((c) => (
                <ChoiceChip key={c.id} on={c.id === selected.id} onClick={() => setSelectedId(c.id)}>
                  {c.name}
                </ChoiceChip>
              ))}
            </ChoiceGroup>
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
                        {cadenceLabel(Math.max(c.frequency_hours, AUTOMATIC_CHECK_HOURS))}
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
              <FacebookPage key={`ads-${selected.id}`} competitor={selected} />
            </div>
          ) : null}

          <div
            className={`mt-5 grid gap-4 @3xl:grid-cols-3 ${managing ? "" : "hidden"}`}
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

      <Panel className="p-5 sm:p-6">
        <PanelHeading eyebrow="Competitors" title="Your portfolio" />

        {competitors.length === 0 ? (
          <p className="mt-6 rounded-xl border border-dashed border-border-strong p-8 text-base text-ink-muted">
            No competitors yet. Add one to start collecting changes.
          </p>
        ) : (
          <div className="mt-6 grid gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
            {competitors.map((competitor) => (
              <CompetitorCard
                key={competitor.id}
                competitor={competitor}
                selected={selected?.id === competitor.id}
                onSelect={() => setSelectedId(competitor.id)}
                onToggleActive={() => toggleActive(competitor)}
                onOpenRunNow={() => {
                  setNotice(null);
                  setRunNowId(competitor.id);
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
        <RunNowDialog
          competitor={competitorForRunNow}
          pending={confirmingRun}
          error={notice}
          onCancel={() => setRunNowId(null)}
          onConfirm={(signalTypes) => runNow(competitorForRunNow.id, signalTypes)}
        />
      ) : null}

      {competitorToDelete ? (
        <DeleteDialog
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
    </PageBody>
  );
}
