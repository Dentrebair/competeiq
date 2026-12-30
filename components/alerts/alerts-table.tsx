"use client";

import { useEffect, useMemo, useState } from "react";

import { AlertDetail } from "@/components/alerts/alert-detail";
import { AlertRow, AlertRowHeadings } from "@/components/alerts/alert-row";
import { FollowUpQuestions, type FollowUpItem } from "@/components/alerts/follow-up-questions";
import { ContextQuestions, useOptionFeedback } from "@/components/alerts/recommendation-feedback";
import { useLiveAlerts } from "@/components/alerts/use-live-alerts";
import { useDraftStore } from "@/components/channels/use-channel-drafts";
import { LiveDot } from "@/components/ui/chips";
import { Select } from "@/components/ui/field";
import { alertSurface } from "@/lib/alert-events";
import { PRIORITY_FILTER_LABEL, matchesPriority, type DecisionProfile, type PriorityFilter } from "@/lib/decision-context";
import { reasonSignals, suggestQuestions, type ContextField } from "@/lib/feedback";
import type { SalesChannel } from "@/lib/merchant-profile";
import { pricePosition, priceSeries } from "@/lib/price-insight";
import { signalTypeLabel } from "@/lib/signals";
import type { Alert, AlertAnalysis, ChannelDraft, OptionFeedback, RecommendationFeedback, SignalConfig } from "@/lib/types/database";

/**
 * The triage queue.
 *
 * Collapsed rows are for scanning; expanding one is for deciding. That split is
 * the whole design: thirty-nine rows each shouting an instruction is the noise
 * this product exists to remove, so the impact reading and the options stay
 * behind a disclosure.
 *
 * Unread is split by where the rules route an alert (alertSurface): what needs
 * attention, and the smaller changes that also make up the weekly digest. Snoozed and
 * Resolved need columns that do not exist yet; a tab that is always empty because the
 * concept was never built is worse than no tab.
 */

type Tab = "attention" | "weekly" | "read";
type Verdict = Pick<RecommendationFeedback, "verdict" | "reason">;

const TAB_LABEL: Record<Tab, string> = { attention: "Needs attention", weekly: "Smaller changes", read: "Read" };
const TABS = Object.keys(TAB_LABEL) as Tab[];

const tabOf = (alert: Alert): Tab => (alert.is_read ? "read" : alertSurface(alert));

/** What a link asked to see: one alert, or one competitor's changes of one kind. */
export type AlertsLink = { alertId?: number; channel?: SalesChannel; competitor?: string; signalType?: string };

/** The tab a link's alerts are on, so it never lands on an empty one. */
function tabFor(alerts: Alert[], link: AlertsLink): Tab {
  const named = alerts.find((a) => a.id === link.alertId);
  if (named) return tabOf(named);
  const linked = alerts.filter((a) => (!link.competitor || a.competitor_name === link.competitor) && (!link.signalType || a.signal_type === link.signalType));
  return (["attention", "weekly"] as const).find((tab) => linked.some((a) => tabOf(a) === tab)) ?? "attention";
}

export function AlertsTable({
  initialAlerts,
  initialAnalyses,
  initialConfigs,
  initialFeedback,
  initialOptionFeedback,
  initialDrafts,
  brandProfile,
  questions = [],
  link = {},
}: {
  initialDrafts: ChannelDraft[];
  initialAlerts: Alert[];
  initialAnalyses: AlertAnalysis[];
  initialConfigs: SignalConfig[];
  initialFeedback: RecommendationFeedback[];
  initialOptionFeedback: OptionFeedback[];
  /** The operator's own price range, for "where does this sit against mine". Null until Store setup is done. */
  brandProfile: DecisionProfile | null;
  /** Alerts they used a day or more ago and have not said anything about. */
  questions?: FollowUpItem[];
  link?: AlertsLink;
}) {
  const { alerts, configs, connection, error, missedLive, toggleRead } = useLiveAlerts(initialAlerts, initialConfigs);
  const [analyses, setAnalyses] = useState<Map<number, AlertAnalysis>>(() => new Map(initialAnalyses.map((row) => [row.alert_id, row])));
  const [feedback, setFeedback] = useState<Map<number, Verdict>>(
    () => new Map(initialFeedback.map((row) => [row.alert_id, { verdict: row.verdict, reason: row.reason }])),
  );
  const options = useOptionFeedback(initialOptionFeedback);
  const drafts = useDraftStore(initialDrafts);
  const [profile, setProfile] = useState<DecisionProfile | null>(brandProfile);
  const [tab, setTab] = useState<Tab>(() => tabFor(initialAlerts, link));
  const [priority, setPriority] = useState<PriorityFilter>("all");
  const [competitor, setCompetitor] = useState(link.competitor ?? "all");
  const [signalType, setSignalType] = useState(link.signalType ?? "all");
  const [expanded, setExpanded] = useState<number | null>(link.alertId ?? null);

  useEffect(() => {
    if (link.alertId) document.getElementById(`alert-${link.alertId}`)?.scrollIntoView({ block: "start" });
  }, [link.alertId]);

  const say = (alertId: number, next: Verdict) => setFeedback((prev) => new Map(prev).set(alertId, next));

  const competitorNames = useMemo(() => [...new Set(alerts.map((a) => a.competitor_name))].sort(), [alerts]);
  const signalTypes = useMemo(() => [...new Set(alerts.map((a) => a.signal_type))].sort(), [alerts]);
  const counts = useMemo(() => {
    const count: Record<Tab, number> = { attention: 0, weekly: 0, read: 0 };
    for (const alert of alerts) count[tabOf(alert)] += 1;
    return count;
  }, [alerts]);
  const visible = useMemo(
    () =>
      alerts.filter(
        (a) =>
          tabOf(a) === tab &&
          (competitor === "all" || a.competitor_name === competitor) &&
          (signalType === "all" || a.signal_type === signalType) &&
          (priority === "all" || matchesPriority(a, priority)),
      ),
    [alerts, tab, competitor, signalType, priority],
  );
  const configFor = useMemo(() => {
    const map = new Map(configs.map((config) => [`${config.competitor_id}:${config.signal_type}`, config]));
    return (alert: Alert) => map.get(`${alert.competitor_id}:${alert.signal_type}`);
  }, [configs]);

  return (
    <div className="flex flex-col gap-4">
      <FollowUpQuestions
        items={questions}
        heading="How did it go?"
        onAnswered={say}
        className="rounded-xl border border-accent-line bg-surface p-5 shadow-[var(--shadow-card)]"
      />

      <div className="rounded-xl border border-border bg-surface shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-b border-border px-3 py-3 sm:px-5">
          <div role="group" aria-label="Which alerts" className="flex items-center gap-1">
            {TABS.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
                className={`relative rounded-lg px-1.5 py-2 text-sm transition-colors sm:px-3 sm:text-base ${
                  tab === key ? "font-semibold text-ink" : "text-ink-muted hover:text-ink"
                }`}
              >
                {TAB_LABEL[key]}
                <span className="tabular ml-1 rounded-full bg-surface-sunken px-1.5 py-0.5 text-sm text-ink-muted sm:ml-2">{counts[key]}</span>
                {tab === key ? <span aria-hidden className="absolute inset-x-1.5 bottom-0 h-0.5 rounded-full bg-accent sm:inset-x-3" /> : null}
              </button>
            ))}
          </div>

          <div className="grid w-full min-w-0 grid-cols-2 items-center gap-2.5 sm:flex sm:w-auto sm:flex-wrap">
            {/* Only rendered with something to choose between: one competitor needs no dropdown. */}
            {competitorNames.length > 1 ? (
              <Select label="Filter by competitor" value={competitor} onChange={(event) => setCompetitor(event.target.value)}>
                <option value="all">All competitors</option>
                {competitorNames.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </Select>
            ) : null}
            {signalTypes.length > 1 ? (
              <Select label="Filter by signal" value={signalType} onChange={(event) => setSignalType(event.target.value)}>
                <option value="all">All signals</option>
                {signalTypes.map((type) => (
                  <option key={type} value={type}>
                    {signalTypeLabel(type)}
                  </option>
                ))}
              </Select>
            ) : null}
            <Select label="Filter by priority" value={priority} onChange={(event) => setPriority(event.target.value as PriorityFilter)}>
              {(Object.keys(PRIORITY_FILTER_LABEL) as PriorityFilter[]).map((key) => (
                <option key={key} value={key}>
                  {PRIORITY_FILTER_LABEL[key]}
                </option>
              ))}
            </Select>
            <LiveDot state={connection} />
          </div>
        </div>

        {profile ? (
          <ContextQuestions
            suggestions={suggestQuestions(reasonSignals(feedback, options.rows), profile)}
            answers={profile}
            onSaved={(field: ContextField, value: string) => setProfile((prev) => (prev ? { ...prev, [field]: value || null } : prev))}
          />
        ) : null}

        {error ? (
          <p role="alert" className="border-b border-border px-5 py-3 text-base text-sev-critical">
            {error}
          </p>
        ) : null}

        {missedLive > 0 ? (
          <p role="status" className="border-b border-border px-5 py-3 text-base text-sev-high">
            {missedLive} live {missedLive === 1 ? "update" : "updates"} arrived incomplete and could not be shown.{" "}
            <button type="button" onClick={() => window.location.reload()} className="underline underline-offset-2">
              Reload
            </button>{" "}
            to see them. They are saved in the database.
          </p>
        ) : null}

        {visible.length === 0 ? (
          <p className="px-5 py-10 text-base text-ink-muted">
            {alerts.length === 0 && configs.length === 0
              ? "No alerts yet. Add a competitor, and what it changes is listed here."
              : whyEmpty({ tab, priority, competitor, signalType, weekly: counts.weekly })}
          </p>
        ) : (
          <>
          <AlertRowHeadings />
          <ul>
            {visible.map((alert) => (
              <li key={alert.id} id={`alert-${alert.id}`} className="relative scroll-mt-16 border-b border-border last:border-b-0 lg:scroll-mt-4">
                <AlertRow
                  alert={alert}
                  config={configFor(alert)}
                  open={expanded === alert.id}
                  onToggle={() => setExpanded((open) => (open === alert.id ? null : alert.id))}
                />
                {expanded === alert.id ? (
                  <AlertDetail
                    alert={alert}
                    analysis={analyses.get(alert.id) ?? null}
                    profile={profile}
                    feedback={feedback.get(alert.id)}
                    onFeedback={(next) => say(alert.id, next)}
                    optionFeedback={options.lookup(alert.id)}
                    onOptionFeedback={options.set(alert.id)}
                    drafts={drafts}
                    initialChannel={alert.id === link.alertId ? link.channel : undefined}
                    position={pricePosition(alert, brandProfile)}
                    series={priceSeries(alerts, alert)}
                    onAnalysed={(analysis) => setAnalyses((prev) => new Map(prev).set(analysis.alert_id, analysis))}
                    onToggleRead={() => void toggleRead(alert)}
                  />
                ) : null}
              </li>
            ))}
          </ul>
          </>
        )}
      </div>
    </div>
  );
}

/** An empty list always says which kind of empty it is. */
function whyEmpty({ tab, priority, competitor, signalType, weekly }: { tab: Tab; priority: PriorityFilter; competitor: string; signalType: string; weekly: number }): string {
  const filters = [competitor !== "all" ? competitor : null, signalType !== "all" ? signalTypeLabel(signalType) : null].filter(Boolean);
  if (filters.length) return `Nothing here for ${filters.join(" · ")} in ${TAB_LABEL[tab]}. Try another tab, or clear a filter above.`;
  if (tab === "weekly" && priority === "all") return "No smaller changes are waiting.";
  if (tab === "attention") {
    if (priority === "severity") return "No high-severity alerts are waiting. Choose All priorities to see everything.";
    if (priority === "impact") {
      return "No alerts scored as high business impact are waiting. Alerts that were not scored are not shown here. Choose All priorities to see everything.";
    }
    return weekly > 0
      ? `Nothing needs attention. ${weekly} smaller ${weekly === 1 ? "change is" : "changes are"} in the next tab.`
      : "Nothing needs attention. That is a good day, not an error.";
  }
  return priority !== "all" ? "No alerts here match this priority filter." : "Nothing has been marked read yet.";
}
