"use client";

import { useState } from "react";

import { AdvisoryNote, BrandContextNote, ScoreExplainer, SuggestedAction } from "@/components/alerts/decision-context";
import { RecommendationFeedbackControl, useOptionFeedback, type OptionState } from "@/components/alerts/recommendation-feedback";
import { AnalysisProgress } from "@/components/analysis/analysis-progress";
import { useAnalysis } from "@/components/analysis/use-analysis";
import { DecisionOptions } from "@/components/decision-options";
import { Panel, PanelHeading } from "@/components/page-header";
import { SeverityChip, SignalTag } from "@/components/ui/chips";
import { EvidenceBody, InsightBlock, WhyItMatters } from "@/components/ui/insight-blocks";
import { eventBadge } from "@/lib/alert-events";
import { alertTitle, severityReason } from "@/lib/alert-title";
import type { DecisionProfile } from "@/lib/decision-context";
import type { Alert, AlertAnalysis, OptionFeedback, RecommendationFeedback } from "@/lib/types/database";

/**
 * The daily briefing: what changed, and the options worth considering.
 *
 * One row per priority alert, each carrying its own set of decisions. The
 * alternatives come from `alert_analyses`, which is generated on request rather
 * than for every alert — so a row without them is the normal state, not an
 * error, and it offers to produce them instead of showing an empty panel.
 *
 * That distinction is deliberate: an empty "decisions to consider" block would
 * claim the model looked and found nothing worth suggesting, which is a very
 * different statement from "nobody has asked yet".
 */

export interface BriefingRow {
  alert: Alert;
  analysis: AlertAnalysis | null;
}

function Avatar({ name }: { name: string }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((word) => word[0]?.toUpperCase() ?? "")
      .join("") || "?";
  return (
    <span
      aria-hidden
      className="grid size-7 shrink-0 place-items-center rounded-full border border-border bg-surface-sunken text-[11px] font-semibold text-ink-muted"
    >
      {initials}
    </span>
  );
}

type Verdict = Pick<RecommendationFeedback, "verdict" | "reason">;

function Row({
  row,
  profile,
  feedback,
  onFeedback,
  optionFeedback,
  onOptionFeedback,
}: {
  row: BriefingRow;
  profile: DecisionProfile | null;
  feedback: Verdict | undefined;
  onFeedback: (next: Verdict) => void;
  optionFeedback: (approach: string) => OptionState | undefined;
  onOptionFeedback: (approach: string, next: OptionState | undefined) => void;
}) {
  const { alert } = row;
  const [analysis, setAnalysis] = useState(row.analysis);
  const run = useAnalysis(alert.id, setAnalysis);

  return (
    <div className="border-t border-border px-5 py-4 first:border-t-0">
      {/*
        One column, not three.

        A three-column grid made every row as tall as its tallest cell, so a
        two-line headline sat above a block of dead space the height of the
        evidence beside it. Stacking removes the problem rather than tuning it.
      */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Avatar name={alert.competitor_name} />
        <span className="text-base font-semibold text-ink">{alert.competitor_name}</span>
        <SeverityChip
          severity={alert.severity}
          aiAvailable={alert.ai_available}
          reason={severityReason(alert)}
        />
        <SignalTag type={alert.signal_type} badge className="text-sm" />
        {eventBadge(alert.event) ? <span className="text-sm text-ink-muted">{eventBadge(alert.event)}</span> : null}
      </div>

      <h3 className="mt-2.5 text-lg font-semibold leading-snug text-ink">{alertTitle(alert)}</h3>

      {/*
        Meaning on the left, evidence on the right, with the action that produces
        more meaning sitting under the evidence that justifies it. The button is
        on every row whether or not options exist, so its position never moves.
      */}
      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] lg:items-start">
        {/*
          `pt-4` matches the evidence card's own padding, so the two section
          labels sit on the same line. Without it WHY IT MATTERS floated 16px
          above EVIDENCE and the row read as two unrelated blocks.
        */}
        <div className="border-l-2 border-accent-line pl-3 pt-4">
          <WhyItMatters alert={alert} />
          <ScoreExplainer alert={alert} className="mt-3" />
          <BrandContextNote alert={alert} profile={profile} className="mt-3" />
        </div>

        <div className="rounded-xl border border-border bg-surface-sunken p-4">
          <InsightBlock label="Evidence">
            <EvidenceBody alert={alert} />
          </InsightBlock>

          {run.status === "running" ? (
            <AnalysisProgress run={run} className="mt-3" />
          ) : (
            <button
              type="button"
              onClick={run.start}
              className="mt-3 w-full rounded-lg bg-solid px-3 py-2 text-base font-medium text-solid-ink
                         transition-colors hover:bg-solid-hover"
            >
              {analysis?.alternatives?.length ? "Regenerate options" : run.error ? "Try again" : "Generate options"}
            </button>
          )}

          {run.error && run.status !== "running" ? (
            <p role="alert" className="mt-2 text-sm text-sev-critical">
              {run.error}
            </p>
          ) : null}
        </div>
      </div>

      <InsightBlock label="Suggested response" className="mt-4 rounded-xl border border-border bg-surface p-4">
        <SuggestedAction alert={alert} />
        <AdvisoryNote className="mt-2" />
        <RecommendationFeedbackControl
          alertId={alert.id}
          current={feedback}
          onChange={onFeedback}
          className="mt-3 border-t border-border pt-3"
        />
      </InsightBlock>

      {analysis?.alternatives?.length ? (
        <DecisionOptions
          className="mt-4"
          alternatives={analysis.alternatives}
          subject={alert.summary}
          alertId={alert.id}
          optionFeedback={optionFeedback}
          onOptionFeedback={onOptionFeedback}
        />
      ) : null}
    </div>
  );
}

export function DailyBriefing({
  rows,
  generatedAt,
  profile,
  initialFeedback,
  initialOptionFeedback,
  smallerChanges = 0,
}: {
  /** Unread alerts left out because they only belong in the weekly digest. */
  smallerChanges?: number;
  rows: BriefingRow[];
  profile: DecisionProfile | null;
  initialFeedback: RecommendationFeedback[];
  initialOptionFeedback: OptionFeedback[];
  /** When the briefing content was produced, if one exists. */
  generatedAt: string | null;
}) {
  const [feedback, setFeedback] = useState<Map<number, Verdict>>(
    () => new Map(initialFeedback.map((row) => [row.alert_id, { verdict: row.verdict, reason: row.reason }])),
  );
  const options = useOptionFeedback(initialOptionFeedback);
  const perspectives = rows.reduce(
    (total, row) => total + (row.analysis?.alternatives?.length ?? 0),
    0,
  );

  return (
    <Panel>
      <div className="px-5 pb-4 pt-5">
        <PanelHeading
          eyebrow={
            generatedAt
              ? `Daily briefing · ${generatedAt.slice(11, 16)} UTC`
              : "Daily briefing"
          }
          title="What changed and the options worth considering"
          aside={
            <span className="tabular text-sm text-ink-faint">
              {rows.length} priority {rows.length === 1 ? "alert" : "alerts"}
              {perspectives > 0 ? ` · ${perspectives} perspectives` : ""}
            </span>
          }
        />
      </div>

      {rows.length === 0 ? (
        <p className="border-t border-border px-5 py-8 text-base text-ink-muted">
          Nothing needs a decision right now. New changes appear here as they are detected.
          {smallerChanges > 0
            ? ` ${smallerChanges} smaller ${smallerChanges === 1 ? "change is" : "changes are"} in Alerts and in the weekly digest under Reports.`
            : ""}
        </p>
      ) : (
        <div className="border-t border-border">
          {rows.map((row) => (
            <Row
              key={row.alert.id}
              row={row}
              profile={profile}
              feedback={feedback.get(row.alert.id)}
              onFeedback={(next) => setFeedback((prev) => new Map(prev).set(row.alert.id, next))}
              optionFeedback={options.lookup(row.alert.id)}
              onOptionFeedback={options.set(row.alert.id)}
            />
          ))}
        </div>
      )}
    </Panel>
  );
}
