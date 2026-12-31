"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";

import { AlertReading } from "@/components/alerts/alert-reading";
import { ChangeRow, changeRowId } from "@/components/alerts/change-row";
import { FollowUpQuestions, type FollowUpItem } from "@/components/alerts/follow-up-questions";
import { ContextQuestions } from "@/components/alerts/recommendation-feedback";
import { useLiveAlerts } from "@/components/alerts/use-live-alerts";
import { useReadings } from "@/components/alerts/use-readings";
import { CARD } from "@/components/page-header";
import { Button, buttonClass, textLink } from "@/components/ui/button";
import { NotUpdating } from "@/components/ui/chips";
import { Empty } from "@/components/ui/empty";
import { Input, Select } from "@/components/ui/field";
import type { Hue } from "@/components/ui/hue";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { Split } from "@/components/ui/split";
import { alertTitle } from "@/lib/alert-title";
import { formatDayKey, utcDayKey } from "@/lib/format";
import type { SalesChannel } from "@/lib/merchant-profile";
import { tabOf as tabsFor, type AlertTab } from "@/lib/overview";
import type { Readings } from "@/lib/readings";
import { signalTypeLabel } from "@/lib/signals";
import type { Alert, Competitor } from "@/lib/types/database";

/**
 * Every change, newest first: the list on the left, the one being read on the right.
 *
 * Unread ones are split into what is important and the smaller changes that also make up the
 * weekly digest. "Earlier" has nothing waiting: what was read, and what stores no longer
 * followed left behind.
 */

type Tab = AlertTab;
const TAB_LABEL: Record<Tab, string> = { attention: "Important", weekly: "Smaller", earlier: "Earlier" };
const TAB_HUE: Record<Tab, Hue> = { attention: "red", weekly: "amber", earlier: "slate" };
const TABS = Object.keys(TAB_LABEL) as Tab[];
const ALL = "all";

type FollowedCompetitor = Pick<Competitor, "id" | "name">;
type TabOf = (alert: Alert) => Tab;

/** What a link asked to see: one alert, one tab, or one competitor's changes of one kind. */
export type AlertsLink = { alertId?: number; tab?: Tab; channel?: SalesChannel; competitor?: string; signalType?: string };
type Filters = { query: string; competitor: string; signalType: string };

const matches = (alert: Alert, { query, competitor, signalType }: Filters) =>
  (competitor === ALL || alert.competitor_name === competitor) &&
  (signalType === ALL || alert.signal_type === signalType) &&
  `${alertTitle(alert)} ${alert.competitor_name} ${alert.product_title ?? ""} ${alert.summary}`.toLowerCase().includes(query.trim().toLowerCase());

/** The tab a link's alerts are on, so it never lands on an empty one. */
function tabFor(alerts: Alert[], tabOf: TabOf, alertId: number | undefined, filters: Filters): Tab {
  const named = alerts.find(({ id }) => id === alertId);
  if (named) return tabOf(named);
  return TABS.find((tab) => alerts.some((alert) => tabOf(alert) === tab && matches(alert, filters))) ?? "attention";
}

/** One group a day. UTC, so the server and the browser agree on which day it was. */
function byDay(alerts: Alert[]): { day: string; alerts: Alert[] }[] {
  const days = new Map<string, Alert[]>();
  for (const alert of alerts) {
    const day = utcDayKey(alert.created_at);
    days.set(day, [...(days.get(day) ?? []), alert]);
  }
  return [...days].map(([day, own]) => ({ day, alerts: own }));
}

export function AlertsView({
  initialAlerts,
  competitors: following,
  readings: initialReadings,
  questions = [],
  link = {},
}: {
  initialAlerts: Alert[];
  competitors: FollowedCompetitor[];
  readings: Readings;
  /** Alerts they used a day or more ago and have not said anything about. */
  questions?: FollowUpItem[];
  link?: AlertsLink;
}) {
  const { alerts, connection, error, missedLive, toggleRead } = useLiveAlerts(initialAlerts);
  const readings = useReadings(initialReadings);
  const tabOf = useMemo(() => tabsFor(following), [following]);
  const [filters, setFilters] = useState<Filters>({ query: "", competitor: link.competitor ?? ALL, signalType: link.signalType ?? ALL });
  const [filtering, setFiltering] = useState(Boolean(link.competitor || link.signalType));
  const [tab, setTab] = useState<Tab>(() => link.tab ?? tabFor(initialAlerts, tabOf, link.alertId, filters));

  const inTab = (which: Tab, using = filters) => alerts.filter((alert) => tabOf(alert) === which && matches(alert, using));
  const [picked, setPicked] = useState<{ id: number | null; opened: boolean }>(() => ({
    id: link.alertId ?? inTab(tab)[0]?.id ?? null,
    opened: link.alertId !== undefined && initialAlerts.some(({ id }) => id === link.alertId),
  }));

  useEffect(() => {
    if (link.alertId) document.getElementById(changeRowId(link.alertId))?.scrollIntoView?.({ block: "nearest" });
  }, [link.alertId]);

  const visible = inTab(tab);
  const selected = alerts.find(({ id }) => id === picked.id) ?? null;
  const competitors = useMemo(() => [...new Set(alerts.map((alert) => alert.competitor_name))].sort(), [alerts]);
  const signalTypes = useMemo(() => [...new Set(alerts.map((alert) => alert.signal_type))].sort(), [alerts]);
  const filtersOn = Number(filters.competitor !== ALL) + Number(filters.signalType !== ALL);

  const openTab = (next: Tab) => {
    setTab(next);
    setPicked({ id: inTab(next)[0]?.id ?? null, opened: false });
  };
  const goBack = () => {
    setPicked((now) => ({ ...now, opened: false }));
    // Once the list is on the page again.
    requestAnimationFrame(() => picked.id !== null && document.getElementById(changeRowId(picked.id))?.focus());
  };

  if (alerts.length === 0) {
    return (
      <Empty
        icon="alerts"
        hue="red"
        title="No alerts yet"
        action={
          <Link href="/competitors" className={buttonClass()}>
            Go to Competitors
          </Link>
        }
      >
        When a competitor you follow changes a price, runs a sale or sells out, it shows up here.
      </Empty>
    );
  }

  const list = (
    <>
      <div className="flex flex-col gap-3 border-b border-border p-4">
        <Segmented label="Which alerts" value={tab} onChange={openTab} options={TABS.map((key) => ({ value: key, label: TAB_LABEL[key], tone: TAB_HUE[key], count: alerts.filter((alert) => tabOf(alert) === key).length }))} />
        <div className="flex gap-2">
          <Input
            type="search"
            aria-label="Search alerts"
            placeholder="Search"
            value={filters.query}
            onChange={(event) => setFilters({ ...filters, query: event.target.value })}
            className="w-full flex-1"
          />
          {competitors.length > 1 || signalTypes.length > 1 ? (
            <Button variant="soft" tone="blue" aria-expanded={filtering} onClick={() => setFiltering(!filtering)} className="px-4">
              Filter{filtersOn ? ` · ${filtersOn}` : ""}
            </Button>
          ) : null}
        </div>
        {filtering ? (
          <div className="flex flex-col gap-2">
            <Select label="Competitor" value={filters.competitor} onChange={(event) => setFilters({ ...filters, competitor: event.target.value })} className="w-full">
              <option value={ALL}>All competitors</option>
              {competitors.map((name) => (
                <option key={name}>{name}</option>
              ))}
            </Select>
            <Select label="Kind of change" value={filters.signalType} onChange={(event) => setFilters({ ...filters, signalType: event.target.value })} className="w-full">
              <option value={ALL}>All kinds of change</option>
              {signalTypes.map((type) => (
                <option key={type} value={type}>
                  {signalTypeLabel(type)}
                </option>
              ))}
            </Select>
          </div>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <div className="px-4 py-10 text-center text-base text-ink-muted">
          <p>{filtersOn || filters.query.trim() ? "Nothing here matches your search." : EMPTY[tab]}</p>
          {filtersOn || filters.query.trim() ? (
            <button type="button" onClick={() => setFilters({ query: "", competitor: ALL, signalType: ALL })} className={`mt-2 ${textLink}`}>
              Clear the search
            </button>
          ) : null}
        </div>
      ) : (
        byDay(visible).map(({ day, alerts: own }) => (
          <section key={day} aria-label={formatDayKey(day)} className="px-2 pb-1">
            <h3 className="eyebrow tabular px-3 pb-1.5 pt-4 text-ink-faint">{formatDayKey(day)}</h3>
            <ul>
              {own.map((alert) => (
                <li key={alert.id}>
                  <ChangeRow alert={alert} showCompetitor bold={tab !== "earlier"} selected={picked.id === alert.id} onSelect={() => setPicked({ id: alert.id, opened: true })} />
                </li>
              ))}
            </ul>
          </section>
        ))
      )}
    </>
  );

  return (
    <>
      <FollowUpQuestions items={questions} heading="How did it go?" onAnswered={readings.say} className={`p-5 sm:p-6 ${CARD}`} />
      <ContextQuestions suggestions={readings.questions} answers={readings.profile ?? {}} onSaved={readings.answer} />
      {connection === "error" ? <NotUpdating /> : null}
      {error ? <Notice>{error}</Notice> : null}
      {missedLive > 0 ? (
        <Notice tone="warning">
          {missedLive} new {missedLive === 1 ? "alert" : "alerts"} couldn&apos;t be shown here.{" "}
          <button type="button" onClick={() => window.location.reload()} className="font-medium underline underline-offset-2">
            Reload the page
          </button>{" "}
          to see {missedLive === 1 ? "it" : "them"}.
        </Notice>
      ) : null}

      <Split list={list} picked={selected?.id ?? null} opened={picked.opened && selected !== null} onBack={goBack} back="All alerts" label="The alert you opened" empty={visible.length ? "Pick an alert to read it." : EMPTY[tab]}>
        {selected ? (
          <AlertReading
            alert={selected}
            reading={readings.of(selected.id)}
            history={alerts}
            initialChannel={selected.id === link.alertId ? link.channel : undefined}
            onToggleRead={() => void toggleRead(selected)}
          />
        ) : null}
      </Split>
    </>
  );
}

/** An empty list always says which kind of empty it is. */
const EMPTY: Record<Tab, string> = {
  attention: "You're all caught up.",
  weekly: "No smaller changes are waiting.",
  earlier: "Alerts move here once you mark them as read.",
};
