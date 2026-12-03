"use client";

import Link from "next/link";
import { useMemo, useState } from "react";

import { SeverityChip, SignalTag, signalTone } from "@/components/ui/chips";
import { EvidenceBody } from "@/components/ui/insight-blocks";
import { alertTitle, severityReason } from "@/lib/alert-title";
import { formatDayKey, formatPrice } from "@/lib/format";
import { SIGNAL_TYPES, signalTypeLabel } from "@/lib/signals";
import {
  MAX_WEEKS,
  alertsInBucket,
  buckets,
  filterTimeline,
  priceNotes,
  type Bucket,
  type TimelineRange,
} from "@/lib/timeline";
import { FREE_TIER_MAX_PRODUCTS_PER_COMPETITOR } from "@/lib/tier";
import type { Alert } from "@/lib/types/database";

/**
 * How often one competitor changed, as bars. Hover a bar for what happened in it,
 * click it to open those changes below the graph.
 *
 * Drawn only from alerts REAL-LEAD recorded for live signals. A day with no bar
 * means no recorded alert, which is not proof that nothing changed, and the graph
 * says so rather than implying full coverage.
 */

const RANGE_LABEL: Record<TimelineRange, string> = { "30d": "30 days", "90d": "90 days", all: "All recorded" };
const MAX_PRICE_NOTES = 3;

function bucketLabel(bucket: Pick<Bucket, "key" | "unit">): string {
  return `${bucket.unit === "week" ? "Week of " : ""}${formatDayKey(bucket.key)}`;
}

function Tooltip({ bucket, alerts, align }: { bucket: Bucket; alerts: Alert[]; align: "left" | "center" | "right" }) {
  const prices = priceNotes(alerts);
  const position = align === "left" ? "left-0" : align === "right" ? "right-0" : "left-1/2 -translate-x-1/2";

  return (
    <div
      role="tooltip"
      className={`pointer-events-none invisible absolute bottom-full z-20 mb-2 w-64 rounded-lg border border-border-strong bg-surface p-3 text-left text-sm opacity-0 shadow-lg
                  group-hover:visible group-hover:opacity-100 group-focus-visible:visible group-focus-visible:opacity-100 ${position}`}
    >
      <p className="font-semibold text-ink">{bucketLabel(bucket)}</p>
      <p className="mt-0.5 text-ink-muted">
        {bucket.total} recorded {bucket.total === 1 ? "change" : "changes"}
      </p>
      <ul className="mt-2 flex flex-col gap-1">
        {SIGNAL_TYPES.filter((type) => bucket.bySignal[type]).map((type) => (
          <li key={type} className={`flex items-center justify-between gap-3 ${signalTone(type).text}`}>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-sm bg-current" />
              <span className="text-ink-muted">{signalTypeLabel(type)}</span>
            </span>
            <span className="tabular font-semibold text-ink">{bucket.bySignal[type]}</span>
          </li>
        ))}
      </ul>
      {prices.length ? (
        <ul className="mt-2 flex flex-col gap-1 border-t border-border pt-2">
          {prices.slice(0, MAX_PRICE_NOTES).map((note, index) => (
            <li key={index} className="tabular text-ink-muted">
              <span className="text-ink">{note.title}</span>: {formatPrice(note.before, note.currency)} to{" "}
              <span className="font-semibold text-ink">{formatPrice(note.after, note.currency)}</span>
            </li>
          ))}
          {prices.length > MAX_PRICE_NOTES ? <li className="text-ink-faint">and {prices.length - MAX_PRICE_NOTES} more</li> : null}
        </ul>
      ) : null}
      <p className="mt-2 text-ink-faint">Click to see the changes</p>
    </div>
  );
}

export function ActivityChart({
  competitor,
  alerts,
  now,
  freeTier = false,
}: {
  competitor: string;
  alerts: Alert[];
  now: number;
  /** True when the free-tier limits are being enforced, which thins the history by design. */
  freeTier?: boolean;
}) {
  const [range, setRange] = useState<TimelineRange>("90d");
  const [openKey, setOpenKey] = useState<string | null>(null);

  const filtered = useMemo(() => filterTimeline(alerts, { range, now }), [alerts, range, now]);
  const data = useMemo(() => buckets(filtered, range, now), [filtered, range, now]);
  const max = Math.max(1, ...data.map((b) => b.total));
  const unit = data[0]?.unit === "day" ? "day" : "week";
  const total = filtered.length;
  const present = SIGNAL_TYPES.filter((type) => data.some((b) => b.bySignal[type]));
  const open = data.find((b) => b.key === openKey && b.total > 0) ?? null;
  const openAlerts = useMemo(() => (open ? alertsInBucket(filtered, open) : []), [open, filtered]);
  const firstEver = alerts.map((a) => a.created_at).sort()[0] ?? null;

  return (
    <section aria-label={`Recorded changes for ${competitor}`} className="mt-5 rounded-xl border border-border p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="eyebrow">Change history</p>
          <p className="mt-0.5 text-sm text-ink-muted">
            {total} recorded {total === 1 ? "change" : "changes"}, shown per {unit}
          </p>
        </div>
        <div className="flex gap-1" role="group" aria-label="Time range">
          {(Object.keys(RANGE_LABEL) as TimelineRange[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={range === key}
              onClick={() => {
                setRange(key);
                setOpenKey(null);
              }}
              className={`rounded-full px-3 py-1 text-sm font-semibold transition-colors ${
                range === key ? "bg-solid text-solid-ink" : "border border-border text-ink-muted hover:border-border-strong hover:text-ink"
              }`}
            >
              {RANGE_LABEL[key]}
            </button>
          ))}
        </div>
      </div>

      {alerts.length === 0 ? (
        <p className="mt-4 text-base text-ink-muted">
          No changes have been recorded for {competitor} yet. History builds as REAL-LEAD records changes, and nothing is filled in from before.
        </p>
      ) : (
        <>
          <div className="mt-5 flex h-40 items-end gap-[3px]">
            {data.map((bucket, index) => {
              const align = index < data.length * 0.25 ? "left" : index > data.length * 0.75 ? "right" : "center";
              const inBucket = bucket.total ? alertsInBucket(filtered, bucket) : [];
              const selected = bucket.key === openKey && bucket.total > 0;

              if (bucket.total === 0) {
                return (
                  <div key={bucket.key} className="flex h-full min-w-0 flex-1 flex-col justify-end" title={`${bucketLabel(bucket)}: no recorded change`}>
                    <span className="h-px w-full bg-border" />
                  </div>
                );
              }
              return (
                <button
                  key={bucket.key}
                  type="button"
                  aria-pressed={selected}
                  aria-label={`${bucketLabel(bucket)}: ${bucket.total} recorded ${bucket.total === 1 ? "change" : "changes"}. Open details`}
                  onClick={() => setOpenKey(selected ? null : bucket.key)}
                  className="group relative flex h-full min-w-0 flex-1 flex-col justify-end focus-visible:outline-none"
                >
                  <Tooltip bucket={bucket} alerts={inBucket} align={align} />
                  <div
                    className={`flex w-full flex-col-reverse overflow-hidden rounded-t transition-opacity group-hover:opacity-80 group-focus-visible:ring-2 group-focus-visible:ring-accent ${
                      openKey && !selected ? "opacity-40" : ""
                    } ${selected ? "ring-2 ring-ink" : ""}`}
                    style={{ height: `${(bucket.total / max) * 100}%` }}
                  >
                    {SIGNAL_TYPES.filter((type) => bucket.bySignal[type]).map((type) => (
                      <span
                        key={type}
                        className={`block w-full bg-current ${signalTone(type).text}`}
                        style={{ height: `${((bucket.bySignal[type] ?? 0) / bucket.total) * 100}%` }}
                      />
                    ))}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="tabular mt-2 flex justify-between text-sm text-ink-faint">
            <span>{formatDayKey(data[0]?.key ?? "unknown")}</span>
            <span>{formatDayKey(data[data.length - 1]?.key ?? "unknown")}</span>
          </div>

          {present.length ? (
            <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {present.map((type) => (
                <li key={type} className={`inline-flex items-center gap-1.5 ${signalTone(type).text}`}>
                  <span aria-hidden className="size-2.5 rounded-sm bg-current" />
                  <span className="text-ink-muted">{signalTypeLabel(type)}</span>
                </li>
              ))}
            </ul>
          ) : null}

          {total === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">No recorded change in this range. That means none was recorded, not that nothing changed.</p>
          ) : null}

          {open ? (
            <div className="mt-4 rounded-xl border border-border bg-surface-sunken p-4" aria-live="polite">
              <div className="flex items-center justify-between gap-3">
                <p className="text-base font-semibold text-ink">
                  {bucketLabel(open)} <span className="font-normal text-ink-muted">· {open.total} recorded {open.total === 1 ? "change" : "changes"}</span>
                </p>
                <button type="button" onClick={() => setOpenKey(null)} className="text-sm font-medium text-ink-muted underline-offset-4 hover:text-ink hover:underline">
                  Close
                </button>
              </div>
              <ul className="mt-3 flex flex-col gap-2">
                {openAlerts.map((alert) => (
                  <li key={alert.id} className="rounded-lg border border-border bg-surface p-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <SignalTag type={alert.signal_type} badge className="text-sm" />
                      <span className="min-w-0 flex-1 text-base font-semibold text-ink">{alertTitle(alert)}</span>
                      <SeverityChip severity={alert.severity} aiAvailable={alert.ai_available} reason={severityReason(alert)} />
                      <time dateTime={alert.created_at} className="tabular text-sm text-ink-faint">
                        {formatDayKey(alert.created_at.slice(0, 10))}, {alert.created_at.slice(11, 16)} UTC
                      </time>
                    </div>
                    <EvidenceBody alert={alert} className="mt-2" />
                    <Link
                      href={`/alerts?competitor=${encodeURIComponent(alert.competitor_name)}&signal=${alert.signal_type}`}
                      className="mt-2 inline-block text-base font-medium text-accent underline-offset-4 hover:underline"
                    >
                      Open in Alerts for the analysis
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <p className="mt-3 text-sm text-ink-faint">
            {firstEver ? `Recorded since ${formatDayKey(firstEver.slice(0, 10))}. ` : ""}
            Only changes REAL-LEAD recorded for the signals it monitors. A day with no bar means no recorded alert, which is not proof nothing changed.
            {freeTier
              ? `On the free tier, checks run weekly and cover up to ${FREE_TIER_MAX_PRODUCTS_PER_COMPETITOR} products per competitor, so this history is thin by design. `
              : ""}
            {range === "all" && data.length === MAX_WEEKS ? ` Showing the latest ${MAX_WEEKS} weeks.` : ""}
          </p>
        </>
      )}
    </section>
  );
}
