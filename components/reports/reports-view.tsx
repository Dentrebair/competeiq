"use client";

import { useEffect, useState, useTransition } from "react";

import { requestDigest } from "@/app/actions/digest";
import { Panel, PanelHeading } from "@/components/page-header";
import { TimeAgo } from "@/components/time-ago";
import { useChat } from "@/components/chat-provider";
import { Button, textLink } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { digestTimestamp } from "@/lib/digest";
import { formatDayKey, formatDayRange, utcDayKey } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import type { Digest } from "@/lib/types/database";
import { tidyText } from "@/lib/tidy-text";

/**
 * Briefs, built on `digests`: a generated document with a headline, a priority action
 * and the alerts it was built from. Written when the owner presses Generate, and each
 * morning by the worker while a competitor has automatic checks on (daily-briefing.ts).
 *
 * "Save as PDF" is the browser's own print dialogue. A brief stays in the app: what is sent
 * out is one alert at a time and Monday's summary (worker/deliver.ts).
 */

function isRenderableDigest(row: unknown): row is Digest {
  if (!row || typeof row !== "object") return false;
  const candidate = row as Partial<Digest>;
  return (
    typeof candidate.id === "string" &&
    typeof candidate.status === "string" &&
    typeof candidate.created_at === "string"
  );
}

const STATUS_STYLE: Record<Digest["status"], { label: string; className: string }> = {
  ready: { label: "Ready", className: "text-sev-low" },
  generating: { label: "Generating", className: "text-sev-high" },
  failed: { label: "Failed", className: "text-sev-critical" },
};

function ReportModal({ digest, onClose }: { digest: Digest; onClose: () => void }) {
  const { openChat } = useChat();

  const period =
    digest.period_start && digest.period_end
      ? formatDayRange(utcDayKey(digest.period_start), utcDayKey(digest.period_end))
      : formatDayKey(utcDayKey(digestTimestamp(digest)));

  return (
    <Dialog label={`Competitive brief, ${period}`} onClose={onClose} className="m-auto w-[calc(100%-2rem)] max-w-2xl rounded-2xl border border-border">
      <div className="flex max-h-[85dvh] flex-col">
        <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-5 sm:px-6">
          <div>
            <p className="eyebrow">Competitive brief</p>
            <h2 className="tabular mt-1 text-xl font-semibold tracking-tight text-ink">{period}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1.5 text-ink-faint transition-colors hover:bg-surface-sunken hover:text-ink"
          >
            <svg aria-hidden viewBox="0 0 16 16" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <path d="m4 4 8 8M12 4l-8 8" />
            </svg>
            <span className="sr-only">Close</span>
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-5 sm:px-6">
          <div className="grid grid-cols-3 divide-x divide-border rounded-xl border border-border">
            {[
              ["Alerts read", digest.alert_count ?? digest.alert_ids?.length ?? 0],
              ["Patterns", digest.patterns?.length ?? 0],
              ["Actions", digest.priority_action ? 1 : 0],
            ].map(([label, value]) => (
              <div key={label as string} className="px-4 py-3">
                <p className="tabular text-2xl font-semibold text-ink">{value}</p>
                <p className="mt-0.5 text-sm text-ink-muted">{label}</p>
              </div>
            ))}
          </div>

          {digest.headline ? (
            <section className="mt-6">
              <p className="eyebrow">Executive summary</p>
              <p className="mt-2 text-base leading-relaxed text-ink">{tidyText(digest.headline)}</p>
            </section>
          ) : null}

          {digest.priority_action ? (
            <section className="mt-6 border-t border-border pt-5">
              <p className="eyebrow">Priority action</p>
              <h3 className="mt-2 text-[17px] font-semibold text-ink">
                {tidyText(digest.priority_action.action)}
              </h3>
              <p className="mt-1.5 text-base leading-relaxed text-ink-muted">
                <span className="font-medium text-ink">Why now: </span>
                {tidyText(digest.priority_action.why_now)}
              </p>
              <button
                type="button"
                onClick={() =>
                  openChat({
                    digestId: digest.id,
                    anchor: "priority_action",
                    subject: digest.headline ?? "This briefing",
                    suggestions: [
                      "Walk me through whether this is the right priority.",
                      "What would I be giving up by doing this?",
                    ],
                  })
                }
                className={`mt-3 text-base print:hidden ${textLink}`}
              >
                Discuss this brief
              </button>
            </section>
          ) : null}

          {digest.patterns?.length ? (
            <section className="mt-6 border-t border-border pt-5">
              <p className="eyebrow">Patterns</p>
              <ul className="mt-2 flex flex-col gap-3">
                {digest.patterns.map((pattern, index) => (
                  <li key={index} className="border-l-2 border-border pl-3">
                    <p className="text-base leading-relaxed text-ink">{tidyText(pattern.pattern)}</p>
                    {pattern.competitors_involved?.length ? (
                      <p className="mt-0.5 text-sm text-ink-faint">
                        {pattern.competitors_involved.join(" · ")}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {digest.alert_ids?.length ? (
            <section className="mt-6 border-t border-border pt-5">
              <p className="eyebrow">Evidence reviewed</p>
              <p className="tabular mt-2 text-base text-ink-muted">
                {digest.alert_ids.length} alerts: {digest.alert_ids.map((id) => `#${id}`).join(", ")}
              </p>
            </section>
          ) : null}

          {digest.status === "failed" ? (
            <Notice className="mt-6">This brief couldn&apos;t be written. Generate a new one to try again.</Notice>
          ) : null}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-border px-5 py-4 sm:px-6 print:hidden">
          <Button variant="outline" onClick={onClose}>
            Close
          </Button>
          <Button onClick={() => window.print()}>Print or save as PDF</Button>
        </footer>
      </div>
    </Dialog>
  );
}

export function ReportsView({ initialDigests }: { initialDigests: Digest[] }) {
  const [digests, setDigests] = useState(initialDigests);
  const [open, setOpen] = useState<Digest | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // A briefing is written by the worker minutes after it is requested, from outside
  // this session. Realtime is the only way the row's arrival reaches the page.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel("digests-reports")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "digests" },
        (payload) => {
          if (!isRenderableDigest(payload.new)) return;
          const incoming = payload.new;
          setDigests((prev) => {
            const index = prev.findIndex((row) => row.id === incoming.id);
            if (index === -1) return [incoming, ...prev];
            const next = [...prev];
            next[index] = incoming;
            return next;
          });
        },
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, []);

  const generating = digests.some((digest) => digest.status === "generating");

  const generate = () =>
    startTransition(async () => {
      setNotice(null);
      const result = await requestDigest(true);
      if (result.error) setNotice(result.error);
      if (result.digest) {
        setDigests((prev) =>
          prev.some((row) => row.id === result.digest!.id) ? prev : [result.digest!, ...prev],
        );
      }
    });

  return (
    <>
      <Panel className="p-5 sm:p-6">
        <PanelHeading
          eyebrow="Create report"
          title="Generate a competitive brief"
          description="AI reads every unread alert and writes one decision brief. While a competitor has automatic checks on, one is also written each morning at 06:00 UTC, but only if something important changed."
        />

        <Button onClick={generate} disabled={pending || generating} className="mt-5">
          {generating ? "Writing…" : pending ? "Requesting…" : "Generate"}
        </Button>

        {notice ? (
          <Notice tone="warning" className="mt-4">
            {notice}
          </Notice>
        ) : null}

        {generating ? (
          <p className="mt-4 rounded-lg border border-dashed border-border-strong px-4 py-3 text-base text-ink-muted">
            A brief is being written now. It takes a few minutes and appears below on its own. No
            need to wait on this page.
          </p>
        ) : null}
      </Panel>

      <Panel>
        <div className="px-5 pb-4 pt-5">
          <PanelHeading eyebrow="History" title="Recent briefs" />
        </div>

        {digests.length === 0 ? (
          <p className="border-t border-border px-5 py-10 text-base text-ink-muted">
            No briefs yet. Generate one above.
          </p>
        ) : (
          <ul>
            {digests.map((digest) => {
              const status = STATUS_STYLE[digest.status];
              const alerts = digest.alert_count ?? digest.alert_ids?.length ?? 0;
              return (
                <li key={digest.id} className="flex items-start justify-between gap-4 border-t border-border px-5 py-4">
                  <div className="min-w-0">
                    <p className="text-base font-medium text-ink">{tidyText(digest.headline) || "Competitive brief"}</p>
                    <p className="tabular mt-0.5 flex flex-wrap gap-x-3 text-sm text-ink-muted">
                      <span className={`font-medium ${status.className}`}>{status.label}</span>
                      <TimeAgo iso={digestTimestamp(digest)} />
                      {digest.period_start && digest.period_end ? (
                        <span>
                          {formatDayKey(utcDayKey(digest.period_start))} to {formatDayKey(utcDayKey(digest.period_end))}
                        </span>
                      ) : null}
                      <span>
                        {alerts} {alerts === 1 ? "alert" : "alerts"}
                      </span>
                    </p>
                  </div>
                  <button type="button" onClick={() => setOpen(digest)} disabled={digest.status === "generating"} className={`shrink-0 text-base ${textLink}`}>
                    View
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      {open ? <ReportModal digest={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
