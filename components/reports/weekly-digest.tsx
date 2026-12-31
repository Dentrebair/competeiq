"use client";

import Link from "next/link";
import { useState } from "react";

import { FollowUpQuestions, type FollowUpItem } from "@/components/alerts/follow-up-questions";
import { Panel, PanelHeading } from "@/components/page-header";
import { buttonClass, textLink } from "@/components/ui/button";
import { SignalTile } from "@/components/ui/chips";
import { Segmented } from "@/components/ui/segmented";
import { alertMovement, alertTitle } from "@/lib/alert-title";
import { formatDayKey, formatPrice, utcDayKey } from "@/lib/format";
import type { Alert } from "@/lib/types/database";
import { WEEK_MS, weekStart, weeklyDigest } from "@/lib/weekly-digest";

/** Rows shown for each kind of change. The rest open on request. */
const SHOWN = 3;

const dayLabel = (at: number) => new Date(at).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });

/** Why there is nothing to list. No change and no check look the same otherwise. */
function nothingSince(lastCheck: string | null, since: number): string {
  if (!lastCheck) return "No store has been checked yet, so there is nothing to list.";
  const day = formatDayKey(utcDayKey(lastCheck));
  return Date.parse(lastCheck) < since ? `No store has been checked since ${day}. Run a check to see what changed.` : `Last checked ${day}. Nothing changed in the last two weeks.`;
}

/** A week's quieter changes. `now` comes from the server so both renders agree on which week it is. */
export function WeeklyDigestPanel({
  alerts,
  now,
  lastCheck,
  questions = [],
}: {
  alerts: Alert[];
  now: number;
  /** When a store was last read, or null when none has been. */
  lastCheck: string | null;
  questions?: FollowUpItem[];
}) {
  const startOf = (week: "last" | "this") => weekStart(now) - (week === "last" ? WEEK_MS : 0);
  const [filled] = useState(() =>
    (["last", "this"] as const).filter((one) => {
      const { sections, important } = weeklyDigest(alerts, startOf(one));
      return sections.length > 0 || important > 0;
    }),
  );
  // Last week, unless only this one has anything to show.
  const [week, setWeek] = useState(filled[0] ?? "last");
  const start = startOf(week);
  const { sections, important } = weeklyDigest(alerts, start);

  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeading
        icon="calendar"
        hue="teal"
        label="Weekly summary"
        title="The smaller changes"
        description={filled.length ? `${dayLabel(start)} to ${dayLabel(start + WEEK_MS - 1)}.` : nothingSince(lastCheck, startOf("last"))}
        aside={
          !filled.length ? (
            <Link href="/competitors" className={buttonClass({ variant: "soft", tone: "blue" })}>
              Open Competitors
            </Link>
          ) : (
            <Segmented
              label="Week"
              value={week}
              onChange={setWeek}
              options={[
                { value: "last", label: "Last week", tone: "teal" },
                { value: "this", label: "This week", tone: "teal" },
              ]}
            />
          )
        }
      />

      {!filled.length ? null : sections.length === 0 ? (
        <p className="mt-5 text-base text-ink-muted">No smaller changes were recorded in this week.</p>
      ) : (
        <div className="mt-6 grid gap-x-10 gap-y-7 @2xl:grid-cols-2">
          {sections.map((section) => (
            <Changes key={`${start}-${section.title}`} title={section.title} note={section.note} alerts={section.alerts} />
          ))}
        </div>
      )}

      {important > 0 ? (
        <p className="mt-6 text-base text-ink-muted">
          {important} bigger {important === 1 ? "change" : "changes"} needed attention.{" "}
          <Link href="/alerts" className={textLink}>
            See Alerts
          </Link>
        </p>
      ) : null}
      <FollowUpQuestions items={questions} heading="Did last week's moves work?" className="mt-6 border-t border-border pt-5" />
    </Panel>
  );
}

function Changes({ title, note, alerts }: { title: string; note: string; alerts: Alert[] }) {
  const [all, setAll] = useState(false);
  return (
    <section>
      <h3 className="text-base font-semibold text-ink" title={note}>
        {title} <span className="tabular font-normal text-ink-faint">{alerts.length}</span>
      </h3>
      <ul className="mt-1 divide-y divide-border">
        {(all ? alerts : alerts.slice(0, SHOWN)).map((alert) => {
          const movement = alertMovement(alert);
          const price = alert.event === "launch" ? formatPrice(alert.current_price, alert.currency) : null;
          const named = (alert.facts?.product_count ? (alert.facts.products ?? []) : []).map((product) =>
            [product.title, formatPrice(product.after ?? null, alert.currency)].filter(Boolean).join(" "),
          );
          const more = (alert.facts?.product_count ?? 0) - named.length;
          return (
            <li key={alert.id} className="flex gap-3 py-3 text-base">
              <SignalTile type={alert.signal_type} className="mt-0.5 size-7 rounded-lg" />
              <div className="min-w-0">
              <span className="text-ink">{alertTitle(alert)}</span>
              <span className="block text-sm text-ink-muted">{[alert.competitor_name, movement ?? price].filter(Boolean).join(" · ")}</span>
              {named.length ? (
                <span className="block text-sm text-ink-muted">
                  {named.join(", ")}
                  {more > 0 ? ` and ${more} more` : ""}
                </span>
              ) : null}
              </div>
            </li>
          );
        })}
      </ul>
      {alerts.length > SHOWN ? (
        <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className={`text-sm ${textLink}`}>
          {all ? "Show fewer" : `Show all ${alerts.length}`}
        </button>
      ) : null}
    </section>
  );
}
