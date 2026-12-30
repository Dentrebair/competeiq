"use client";

import Link from "next/link";
import { useState } from "react";

import { FollowUpQuestions, type FollowUpItem } from "@/components/alerts/follow-up-questions";
import { Panel, PanelHeading } from "@/components/page-header";
import { textLink } from "@/components/ui/button";
import { ChoiceChip, ChoiceGroup } from "@/components/ui/choice-chip";
import { alertMovement, alertTitle } from "@/lib/alert-title";
import { formatPrice } from "@/lib/format";
import type { Alert } from "@/lib/types/database";
import { WEEK_MS, weekStart, weeklyDigest } from "@/lib/weekly-digest";

const dayLabel = (at: number) =>
  new Date(at).toLocaleDateString("en", { day: "numeric", month: "short", timeZone: "UTC" });

/** A week's quieter changes. `now` comes from the server so both renders agree on which week it is. */
export function WeeklyDigestPanel({ alerts, now, questions = [] }: { alerts: Alert[]; now: number; questions?: FollowUpItem[] }) {
  const thisWeek = weekStart(now);
  const [start, setStart] = useState(thisWeek - WEEK_MS);
  const { sections, important } = weeklyDigest(alerts, start);

  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeading
        eyebrow="Weekly digest"
        title={`${dayLabel(start)} to ${dayLabel(start + WEEK_MS - 1)}`}
        description="The quieter changes from the week, Monday to Sunday. Put together from your alerts, with no AI cost."
        aside={
          <ChoiceGroup label="Week">
            {(
              [
                ["Last week", thisWeek - WEEK_MS],
                ["This week so far", thisWeek],
              ] as const
            ).map(([label, value]) => (
              <ChoiceChip key={label} on={start === value} onClick={() => setStart(value)}>
                {label}
              </ChoiceChip>
            ))}
          </ChoiceGroup>
        }
      />

      {sections.length === 0 ? (
        <p className="mt-5 text-base text-ink-muted">No smaller changes were recorded in this week.</p>
      ) : (
        <div className="mt-5 grid gap-x-8 gap-y-6 @2xl:grid-cols-2">
          {sections.map((section) => (
            <section key={section.title}>
              <h3 className="text-base font-semibold text-ink">
                {section.title} <span className="tabular font-normal text-ink-faint">{section.alerts.length}</span>
              </h3>
              <p className="text-sm text-ink-faint">{section.note}</p>
              <ul className="mt-2 flex flex-col gap-2">
                {section.alerts.map((alert) => {
                  const movement = alertMovement(alert);
                  const price = alert.event === "launch" ? formatPrice(alert.current_price, alert.currency) : null;
                  const named = (alert.facts?.product_count ? (alert.facts.products ?? []) : []).map((product) =>
                    [product.title, formatPrice(product.after ?? null, alert.currency)].filter(Boolean).join(" "),
                  );
                  const more = (alert.facts?.product_count ?? 0) - named.length;
                  return (
                    <li key={alert.id} className="border-l-2 border-border pl-3 text-base">
                      <span className="text-ink">{alertTitle(alert)}</span>
                      <span className="block text-sm text-ink-muted">
                        {[alert.competitor_name, movement ?? price].filter(Boolean).join(" · ")}
                      </span>
                      {named.length ? (
                        <span className="block text-sm text-ink-muted">
                          {named.join(", ")}
                          {more > 0 ? ` and ${more} more` : ""}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}

      {important > 0 ? (
        <p className="mt-5 border-t border-border pt-4 text-sm text-ink-muted">
          {important} bigger {important === 1 ? "change" : "changes"} in this week needed attention.{" "}
          <Link href="/alerts" className={textLink}>
            See Alerts
          </Link>
        </p>
      ) : null}
      <FollowUpQuestions items={questions} heading="Did last week's moves work?" className="mt-5 border-t border-border pt-5" />
    </Panel>
  );
}
