"use client";

import { useEffect, useState, useTransition } from "react";

import { requestDigest } from "@/app/actions/digest";
import { useChat } from "@/components/chat-provider";
import { Panel, PanelHeading } from "@/components/page-header";
import { TimeAgo } from "@/components/time-ago";
import { Button, textLink } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Chevron } from "@/components/ui/field";
import { TileLabel } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import { digestTimestamp } from "@/lib/digest";
import { formatDayKey, formatDayRange, utcDayKey } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";
import { tidyText } from "@/lib/tidy-text";
import type { Digest } from "@/lib/types/database";

/** Past briefings listed at once. Older ones open on request. */
const SHOWN = 5;

function isRenderableDigest(row: unknown): row is Digest {
  if (!row || typeof row !== "object") return false;
  const candidate = row as Partial<Digest>;
  return typeof candidate.id === "string" && typeof candidate.status === "string" && typeof candidate.created_at === "string";
}

const alertsRead = (digest: Digest) => digest.alert_count ?? digest.alert_ids?.length ?? 0;
const counted = (n: number) => `${n} ${n === 1 ? "alert" : "alerts"}`;

/**
 * Briefings, built on `digests`: what the unread alerts add up to, and the one thing to do
 * first. Written only when the owner asks (ADR-0015). They stay in the app: what is sent out
 * is one alert at a time and Monday's summary (worker/deliver.ts).
 */
export function ReportsView({
  initialDigests,
  unread,
}: {
  initialDigests: Digest[];
  /** Unread changes at the stores followed now: what a new briefing would be written from. */
  unread: number;
}) {
  const [digests, setDigests] = useState(initialDigests);
  const [open, setOpen] = useState<Digest | null>(null);
  const [all, setAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // A briefing is written by the worker after it is requested, from outside this session.
  // Realtime is the only way the row's arrival reaches the page.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel("digests-reports")
      .on("postgres_changes", { event: "*", schema: "public", table: "digests" }, (payload) => {
        if (!isRenderableDigest(payload.new)) return;
        const incoming = payload.new;
        setDigests((prev) => {
          const index = prev.findIndex((row) => row.id === incoming.id);
          if (index === -1) return [incoming, ...prev];
          const next = [...prev];
          next[index] = incoming;
          return next;
        });
      })
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, []);

  const writing = pending || digests.some((digest) => digest.status === "generating");

  const generate = () =>
    startTransition(async () => {
      setNotice(null);
      const result = await requestDigest(true);
      if (result.error) setNotice(result.error);
      const started = result.digest;
      if (started) setDigests((prev) => (prev.some((row) => row.id === started.id) ? prev : [started, ...prev]));
    });

  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeading
        icon="sparkles"
        hue="purple"
        label="Briefings"
        title="What it all adds up to"
        description={
          unread
            ? `AI reads your ${unread === 1 ? "unread change" : `${unread} unread changes`} and says what to do first.`
            : "Nothing unread at the stores you follow, so there is nothing to sum up."
        }
        aside={
          unread || writing ? (
            <Button tone="purple" icon="sparkles" onClick={generate} disabled={writing}>
              {writing ? "Writing…" : "Write a briefing"}
            </Button>
          ) : null
        }
      />
      {notice ? (
        <Notice tone="warning" className="mt-4">
          {notice}
        </Notice>
      ) : null}
      {writing ? (
        <p role="status" className="mt-4 text-base text-ink-muted">
          It appears here by itself when it is ready. You don&apos;t have to wait on this page.
        </p>
      ) : null}

      {digests.length === 0 ? (
        writing || !unread ? null : <p className="mt-5 text-base text-ink-muted">None written yet.</p>
      ) : (
        <ul className="mt-4 divide-y divide-border border-t border-border">
          {(all ? digests : digests.slice(0, SHOWN)).map((digest) => (
            <li key={digest.id}>
              {digest.status === "ready" ? (
                <button type="button" onClick={() => setOpen(digest)} className="group flex w-full items-center gap-3 py-3.5 text-left">
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-base font-medium text-ink group-hover:text-accent">{tidyText(digest.headline) || "Briefing"}</span>
                    <span className="tabular text-sm text-ink-muted">
                      <TimeAgo iso={digestTimestamp(digest)} /> · {counted(alertsRead(digest))}
                    </span>
                  </span>
                  <Chevron className="size-4 shrink-0 -rotate-90 text-ink-faint" />
                </button>
              ) : (
                <p className="py-3.5 text-base text-ink-muted">
                  {digest.status === "generating" ? "Being written now" : "This one couldn't be written. Write a new one to try again"} ·{" "}
                  <TimeAgo iso={digestTimestamp(digest)} />
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {digests.length > SHOWN && !all ? (
        <button type="button" onClick={() => setAll(true)} className={`mt-3 text-base ${textLink}`}>
          Show older briefings
        </button>
      ) : null}

      {open ? <Briefing digest={open} onClose={() => setOpen(null)} /> : null}
    </Panel>
  );
}

/** One briefing, to read or to print. "Save as PDF" is the browser's own print window. */
function Briefing({ digest, onClose }: { digest: Digest; onClose: () => void }) {
  const { openChat } = useChat();
  const period =
    digest.period_start && digest.period_end
      ? formatDayRange(utcDayKey(digest.period_start), utcDayKey(digest.period_end))
      : formatDayKey(utcDayKey(digestTimestamp(digest)));

  const discuss = () => {
    // The chat sits beside the page, which this window would cover.
    onClose();
    openChat({
      digestId: digest.id,
      anchor: "priority_action",
      subject: tidyText(digest.headline) || "This briefing",
      suggestions: ["Walk me through whether this is the right priority.", "What would I be giving up by doing this?"],
    });
  };

  return (
    <Dialog
      label={`${period} · ${counted(alertsRead(digest))}`}
      title={tidyText(digest.headline) || "Briefing"}
      width="xl"
      onClose={onClose}
      footer={
        <>
          <Button variant="soft" onClick={() => window.print()}>
            Print or save as PDF
          </Button>
          <Button onClick={onClose}>Done</Button>
        </>
      }
    >
      {digest.priority_action ? (
        <section className="mb-6 rounded-2xl bg-blue-wash p-5">
          <TileLabel icon="flag" hue="blue">
            Do this first
          </TileLabel>
          <p className="mt-3 text-lg font-semibold leading-snug text-ink">{tidyText(digest.priority_action.action)}</p>
          <p className="mt-2 text-base text-ink-muted">{tidyText(digest.priority_action.why_now)}</p>
          <button type="button" onClick={discuss} className={`mt-3 text-base print:hidden ${textLink}`}>
            Ask about this
          </button>
        </section>
      ) : null}

      {digest.patterns?.length ? (
        <section>
          <TileLabel icon="eye" hue="sky">
            Patterns
          </TileLabel>
          <ul className="mt-1 divide-y divide-border">
            {digest.patterns.map((pattern) => (
              <li key={pattern.pattern} className="py-3">
                <p className="text-base text-ink">{tidyText(pattern.pattern)}</p>
                {pattern.competitors_involved?.length ? <p className="text-sm text-ink-muted">{pattern.competitors_involved.join(" · ")}</p> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Dialog>
  );
}
