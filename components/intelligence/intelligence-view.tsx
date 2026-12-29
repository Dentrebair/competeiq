"use client";

import { useMemo, useState } from "react";

import { progressColor } from "@/lib/progress-color";
import { toPoints } from "@/lib/points";
import { RecommendationFeedbackControl, useOptionFeedback, type OptionState } from "@/components/alerts/recommendation-feedback";
import { AdvisoryNote, BrandContextNote, ScoreExplainer, SuggestedAction } from "@/components/alerts/decision-context";
import { AnalysisProgress } from "@/components/analysis/analysis-progress";
import { useAnalysis } from "@/components/analysis/use-analysis";
import { useChat } from "@/components/chat-provider";
import { ChannelDrafts } from "@/components/channels/channel-drafts";
import { useDraftStore, type DraftStore } from "@/components/channels/use-channel-drafts";
import { DecisionOptions } from "@/components/decision-options";
import { TimeAgo } from "@/components/time-ago";
import { SeverityChip, SignalMark, SignalTag } from "@/components/ui/chips";
import { CollapsibleSection, SectionCard } from "@/components/ui/colored-section";
import { EvidenceBody, SentenceList, StoreMatch } from "@/components/ui/insight-blocks";
import { alertTitle, severityReason } from "@/lib/alert-title";
import type { DecisionProfile } from "@/lib/decision-context";
import { formatDayKey, utcDayKey } from "@/lib/format";
import { SIGNAL_TYPES, SIGNAL_TYPE_LABELS } from "@/lib/signals";
import { normalizeSeverity, type Alert, type AlertAnalysis, type ChannelDraft, type OptionFeedback, type RecommendationFeedback } from "@/lib/types/database";

/**
 * Investigate one competitor move.
 *
 * Two panes: a list of changes, and one reading of the selected change that runs
 * from conclusion to proof (what it is, why it matters, what to do, then the
 * evidence, the deeper reading and the chat, shut until wanted).
 *
 * The evidence leads with the *text* comparison. Screenshots would be the obvious
 * hero, but nothing in this system stores an image, and most signal types never
 * will — a view built around a picture would be empty far more often than not.
 */

type Range = "24h" | "7d" | "30d" | "all";

const RANGE_MS: Record<Range, number | null> = {
  "24h": 86_400_000,
  "7d": 7 * 86_400_000,
  "30d": 30 * 86_400_000,
  all: null,
};

const RANGE_LABEL: Record<Range, string> = {
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  all: "All time",
};

function Select({
  value,
  onChange,
  options,
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  label: string;
}) {
  return (
    <label className="relative inline-flex">
      <span className="sr-only">{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="appearance-none rounded-lg border border-border bg-surface py-2 pl-3 pr-8 text-base text-ink
                   transition-colors hover:border-border-strong focus:border-accent focus:outline-none"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <svg
        aria-hidden
        viewBox="0 0 16 16"
        className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="m4 6 4 4 4-4" />
      </svg>
    </label>
  );
}

/**
 * One alert, read from conclusion to proof: what happened, why it matters, what to
 * do, then the supporting material shut by default. The first screen answers "does
 * this matter and what do I do"; the numbers, the deeper reading and the chat are
 * one click away and each has its own colour.
 */
function DetailPane({
  alert,
  analysis,
  profile,
  feedback,
  onFeedback,
  optionFeedback,
  onOptionFeedback,
  drafts,
  onAnalysed,
}: {
  alert: Alert;
  drafts: DraftStore;
  analysis: AlertAnalysis | null;
  profile: DecisionProfile | null;
  feedback: Pick<RecommendationFeedback, "verdict" | "reason"> | undefined;
  onFeedback: (next: Pick<RecommendationFeedback, "verdict" | "reason">) => void;
  optionFeedback: (approach: string) => OptionState | undefined;
  onOptionFeedback: (approach: string, next: OptionState | undefined) => void;
  onAnalysed: (analysis: AlertAnalysis) => void;
}) {
  const { openChat } = useChat();
  const run = useAnalysis(alert.id, onAnalysed);
  const hasOptions = Boolean(analysis?.alternatives?.length);

  const questions = [
    "How does this affect my margin on comparable products?",
    alert.product_title ? `Do I sell anything comparable to ${alert.product_title}?` : "Which of my products does this overlap?",
    "Is this worth responding to at all?",
  ];

  return (
    <article className="flex flex-col gap-4 lg:min-h-0 lg:overflow-y-auto lg:pr-1">
      <header className="rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)]">
        <div className="flex items-start gap-3">
          <SignalMark type={alert.signal_type} />
          <div className="min-w-0">
            <p className="eyebrow">{alert.competitor_name}</p>
            <h2 className="mt-1 text-2xl font-semibold leading-tight tracking-tight text-ink">{alertTitle(alert)}</h2>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-ink-faint">
          <SeverityChip severity={alert.severity} aiAvailable={alert.ai_available} reason={severityReason(alert)} />
          <SignalTag type={alert.signal_type} badge className="text-sm" />
          <span>
            Detected <TimeAgo iso={alert.created_at} />
          </span>
        </div>
        <SentenceList text={alert.summary} tone="text-ink-muted" className="mt-3" />
        <ScoreExplainer alert={alert} className="mt-3" />
      </header>

      <SectionCard
        tone="insight"
        title="So what"
        aside={
          <span
            className="rounded-full border border-border px-2 py-0.5 text-xs text-ink-faint"
            title="Written by AI from the collected signals. Read it as a starting point, not a finding."
          >
            AI-written
          </span>
        }
      >
        <StoreMatch alert={alert} />
        {alert.impact ? (
          <SentenceList text={alert.impact} />
        ) : !alert.ai_available ? (
          <p className="text-base leading-relaxed text-ink-faint">
            Automated interpretation failed for this signal, so it has no impact reading. The evidence is unaffected.
          </p>
        ) : (
          <p className="text-base leading-relaxed text-ink-muted">
            Not yet read against your own catalogue. Compare options below to do that.
          </p>
        )}
        <BrandContextNote alert={alert} profile={profile} className="mt-3 border-t border-border pt-3" />
      </SectionCard>

      <SectionCard tone="action" title="Do this">
        <SuggestedAction alert={alert} />
        <AdvisoryNote className="mt-2" />
        <RecommendationFeedbackControl
          alertId={alert.id}
          current={feedback}
          onChange={onFeedback}
          className="mt-3 border-t border-border pt-3"
        />
        <ChannelDrafts alert={alert} profile={profile} store={drafts} className="mt-4 border-t border-border pt-4" />

        {hasOptions ? (
          <DecisionOptions
            className="mt-4"
            alternatives={analysis!.alternatives}
            subject={alert.summary}
            alertId={alert.id}
            columns={1}
            optionFeedback={optionFeedback}
            onOptionFeedback={onOptionFeedback}
          />
        ) : run.status === "running" ? (
          <AnalysisProgress run={run} label="Comparing options" className="mt-4" />
        ) : (
          <>
            <button
              type="button"
              onClick={run.start}
              className="mt-4 inline-flex items-center gap-2 rounded-lg bg-solid px-4 py-2.5 text-base font-medium text-solid-ink transition-colors hover:bg-solid-hover"
            >
              {run.error ? "Try again" : "Compare 2 options"}
              <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 2.2 9.3 5.4 12.5 6.7 9.3 8 8 11.2 6.7 8 3.5 6.7 6.7 5.4 8 2.2Z" />
              </svg>
            </button>
            {run.error ? (
              <p role="alert" className="mt-2 text-base text-sev-critical">
                {run.error}
              </p>
            ) : null}
          </>
        )}
      </SectionCard>

      <CollapsibleSection tone="evidence" title="Evidence" hint="The numbers behind this change">
        <div className="space-y-3">
          <div className="rounded-lg border border-border bg-surface-sunken px-4 py-3">
            <EvidenceBody alert={alert} size="lg" />
          </div>
          {/*
            Provenance the system can actually vouch for. A "source verified" tick
            would imply a check nobody performs; naming the workflow and run is
            true and just as reassuring.
          */}
          <p className="tabular flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-faint">
            <span className="font-medium text-ink-muted">{alert.workflow}</span>
            captured this
            {alert.execution_id ? ` · run ${alert.execution_id}` : ""}
            {` · ${alert.created_at.slice(0, 16).replace("T", " ")} UTC`}
          </p>
        </div>
      </CollapsibleSection>

      {analysis?.deeper_impact ? (
        <CollapsibleSection tone="deeper" title="Deeper reading" hint="What it means for your business, in short points">
          <ul className="space-y-2 text-base leading-snug text-ink">
            {toPoints(analysis.deeper_impact).map((point) => (
              <li key={point} className="flex gap-2.5">
                <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-sec-deeper" />
                <span className="min-w-0">{point}</span>
              </li>
            ))}
          </ul>
        </CollapsibleSection>
      ) : null}

      <CollapsibleSection tone="ask" title="Ask about this" hint="Chat about this move with the assistant">
        {/*
          Not model output: these are composed from the fields on the row, so they are
          always answerable from evidence already on screen.
        */}
        <div className="flex flex-col gap-1.5">
          {questions.map((question) => (
            <button
              key={question}
              type="button"
              onClick={() =>
                openChat({ alertId: alert.id, anchor: "question", subject: alert.summary, suggestions: [question] })
              }
              className="rounded-lg border border-dashed border-border-strong px-3 py-2 text-left text-base text-ink-muted transition-colors hover:border-sec-ask hover:bg-sec-ask-wash hover:text-ink"
            >
              {question}
            </button>
          ))}
          <button
            type="button"
            onClick={() =>
              openChat({
                alertId: alert.id,
                anchor: "impact",
                subject: alert.summary,
                suggestions: [
                  "How does this affect my margins?",
                  "Which of my products does this hit hardest?",
                  "Is this worth responding to at all?",
                ],
              })
            }
            className="mt-1 inline-flex items-center gap-1.5 self-start text-base font-medium text-sec-ask underline-offset-4 hover:underline"
          >
            Ask something else
          </button>
        </div>
      </CollapsibleSection>
    </article>
  );
}

export function IntelligenceView({
  alerts,
  now,
  initialAnalyses,
  initialFeedback,
  initialOptionFeedback,
  initialDrafts,
  competitors,
  profile,
}: {
  initialDrafts: ChannelDraft[];
  alerts: Alert[];
  /** Request time from the server. See the page for why it is not read here. */
  now: number;
  initialAnalyses: AlertAnalysis[];
  initialFeedback: RecommendationFeedback[];
  initialOptionFeedback: OptionFeedback[];
  competitors: string[];
  /** Store Setup, so the detail can say what a reading was based on. Null before setup. */
  profile: DecisionProfile | null;
}) {
  const [analyses, setAnalyses] = useState(
    () => new Map(initialAnalyses.map((row) => [row.alert_id, row])),
  );
  const [feedback, setFeedback] = useState<Map<number, Pick<RecommendationFeedback, "verdict" | "reason">>>(
    () => new Map(initialFeedback.map((row) => [row.alert_id, { verdict: row.verdict, reason: row.reason }])),
  );
  const options = useOptionFeedback(initialOptionFeedback);
  const drafts = useDraftStore(initialDrafts);
  const [query, setQuery] = useState("");
  const [competitor, setCompetitor] = useState("all");
  const [signal, setSignal] = useState("all");
  const [severity, setSeverity] = useState("all");
  const [range, setRange] = useState<Range>("7d");
  const [selectedId, setSelectedId] = useState<number | null>(alerts[0]?.id ?? null);

  const filtered = useMemo(() => {
    const window = RANGE_MS[range];
    const cutoff = window ? now - window : null;
    const needle = query.trim().toLowerCase();

    return alerts.filter((alert) => {
      if (cutoff && new Date(alert.created_at).getTime() < cutoff) return false;
      if (competitor !== "all" && alert.competitor_name !== competitor) return false;
      if (signal !== "all" && alert.signal_type !== signal) return false;
      if (severity !== "all") {
        if (severity === "unclassified") {
          if (alert.ai_available) return false;
        } else if (!alert.ai_available || normalizeSeverity(alert.severity) !== severity) {
          return false;
        }
      }
      if (needle) {
        const haystack = `${alert.summary} ${alert.competitor_name} ${alert.product_title ?? ""}`;
        if (!haystack.toLowerCase().includes(needle)) return false;
      }
      return true;
    });
  }, [alerts, now, query, competitor, signal, severity, range]);

  // Grouped by UTC day. Same reasoning as everywhere else in this app: a local
  // key would place a late-evening alert in a different group on the server than
  // in the browser and the two renders would disagree about structure.
  const groups = useMemo(() => {
    const out: { key: string; alerts: Alert[] }[] = [];
    for (const alert of filtered) {
      const key = utcDayKey(alert.created_at);
      const last = out[out.length - 1];
      if (last && last.key === key) last.alerts.push(alert);
      else out.push({ key, alerts: [alert] });
    }
    return out;
  }, [filtered]);

  const selected = filtered.find((alert) => alert.id === selectedId) ?? filtered[0] ?? null;

  return (
    <div className="flex flex-col gap-4 px-8">
      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-[240px] flex-1">
          <span className="sr-only">Search competitor or change</span>
          <svg
            aria-hidden
            viewBox="0 0 16 16"
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-ink-faint"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          >
            <circle cx="7.2" cy="7.2" r="4.4" />
            <path d="m10.6 10.6 3 3" />
          </svg>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search competitor or change"
            className="w-full rounded-lg border border-border bg-surface py-2 pl-9 pr-3 text-base text-ink
                       placeholder:text-ink-faint focus:border-accent focus:outline-none"
          />
        </label>

        <Select
          label="Competitor"
          value={competitor}
          onChange={setCompetitor}
          options={[
            { value: "all", label: "All competitors" },
            ...competitors.map((name) => ({ value: name, label: name })),
          ]}
        />
        <Select
          label="Signal"
          value={signal}
          onChange={setSignal}
          options={[
            { value: "all", label: "Tracked signals" },
            ...SIGNAL_TYPES.map((type) => ({ value: type, label: SIGNAL_TYPE_LABELS[type] })),
          ]}
        />
        <Select
          label="Severity"
          value={severity}
          onChange={setSeverity}
          options={[
            { value: "all", label: "All severity" },
            { value: "critical", label: "Critical" },
            { value: "high", label: "High" },
            { value: "medium", label: "Medium" },
            { value: "low", label: "Low" },
            { value: "unclassified", label: "Unclassified" },
          ]}
        />
        <Select
          label="Time range"
          value={range}
          onChange={(value) => setRange(value as Range)}
          options={(Object.keys(RANGE_LABEL) as Range[]).map((key) => ({
            value: key,
            label: RANGE_LABEL[key],
          }))}
        />
      </div>

      {/*
        The evidence column used to take the largest share and spent most of it
        on empty space — a price comparison is four numbers, and it was sized for
        a screenshot pair that does not exist. The interpretation is the longest
        prose on the screen, so the ratio is inverted: evidence sized to its
        content, insight given the room.
      */}
      {/* On wide screens each column scrolls on its own, so reading a long detail never
          scrolls the list away and the list never has to be scrolled to reach the detail. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:h-[calc(100vh-12rem)] lg:grid-cols-[300px_minmax(0,1fr)] lg:items-stretch xl:grid-cols-[320px_minmax(0,1fr)]">
        <div className="rounded-xl border border-border bg-surface shadow-[var(--shadow-card)] lg:min-h-0 lg:overflow-y-auto">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <p className="eyebrow">Signal timeline</p>
            <span className="tabular text-sm text-ink-faint">
              {filtered.length} {filtered.length === 1 ? "change" : "changes"}
            </span>
          </div>

          {groups.length === 0 ? (
            <p className="px-4 py-8 text-base text-ink-muted">
              Nothing matches these filters. Widen the range or clear the search.
            </p>
          ) : (
            <div className="max-h-[70vh] overflow-y-auto">
              {groups.map((group) => (
                <div key={group.key}>
                  <p className="sticky top-0 z-10 bg-surface/95 px-4 py-2 text-xs font-semibold uppercase tracking-wider text-ink-muted backdrop-blur-sm">
                    {formatDayKey(group.key)}
                  </p>
                  {group.alerts.map((alert) => {
                    const active = selected?.id === alert.id;
                    return (
                      <button
                        key={alert.id}
                        type="button"
                        onClick={() => setSelectedId(alert.id)}
                        className={`relative block w-full border-b border-border px-4 py-3 text-left transition-colors ${
                          active ? "bg-accent-wash/60" : "hover:bg-surface-sunken"
                        }`}
                      >
                        {active ? (
                          <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-accent" />
                        ) : null}
                        {/*
                          Headline only. A four-line paragraph per row turns the
                          timeline into a wall of prose you have to read rather
                          than scan; the full sentence is one click away in the
                          evidence pane.
                        */}
                        <p className="text-base font-semibold leading-snug text-ink">
                          {alertTitle(alert)}
                        </p>
                        <div className="mt-1 flex items-center justify-between gap-2 text-sm text-ink-faint">
                          <span className="min-w-0 truncate">
                            {alert.competitor_name} · <TimeAgo iso={alert.created_at} />
                          </span>
                          {alert.impact_score !== null && alert.impact_score !== undefined ? (
                            <span
                              className="inline-flex shrink-0 items-center gap-1.5 font-semibold tabular-nums text-ink-muted"
                              title="Business impact: based on your current business context"
                            >
                              <span
                                aria-hidden
                                className="size-2 rounded-full"
                                style={{ background: progressColor(100 - alert.impact_score) }}
                              />
                              {alert.impact_score}%
                            </span>
                          ) : (
                            <SeverityChip
                              severity={alert.severity}
                              aiAvailable={alert.ai_available}
                              reason={severityReason(alert)}
                            />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>

        {selected ? (
          <DetailPane
            key={selected.id}
            alert={selected}
            analysis={analyses.get(selected.id) ?? null}
            profile={profile}
            feedback={feedback.get(selected.id)}
            onFeedback={(next) => setFeedback((prev) => new Map(prev).set(selected.id, next))}
            optionFeedback={options.lookup(selected.id)}
            onOptionFeedback={options.set(selected.id)}
            drafts={drafts}
            onAnalysed={(analysis) => setAnalyses((prev) => new Map(prev).set(analysis.alert_id, analysis))}
          />
        ) : (
          <div className="rounded-xl border border-dashed border-border-strong p-10">
            <p className="text-base text-ink-muted">
              Select a change on the left to see what it means and what to do.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
