"use client";

import Link from "next/link";
import { useState } from "react";

import { markAlertRead, markAlertUnread } from "@/app/actions/alerts";
import { AlertReading } from "@/components/alerts/alert-reading";
import { ChangeRow, changeRowId } from "@/components/alerts/change-row";
import { useReadings } from "@/components/alerts/use-readings";
import { TimeAgo } from "@/components/time-ago";
import { Avatar } from "@/components/ui/avatar";
import { buttonClass, textLink } from "@/components/ui/button";
import { Chevron } from "@/components/ui/field";
import { Icon, IconTile } from "@/components/ui/icon";
import { Notice } from "@/components/ui/notice";
import { Split } from "@/components/ui/split";
import { needsAttention, type CompetitorChanges } from "@/lib/overview";
import type { Readings } from "@/lib/readings";
import type { Alert } from "@/lib/types/database";

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;
const ROW = "flex min-h-14 w-full items-center gap-3 rounded-lg px-3 py-3 text-left transition-colors hover:bg-surface-sunken";
const OpenMark = ({ open }: { open: boolean }) => <Chevron className={`size-4 shrink-0 text-ink-faint transition-transform ${open ? "rotate-180" : ""}`} />;

/**
 * Who changed what, opened one step at a time: a competitor shows its changes below it, and a
 * change opens on the right. The first one is open already.
 */
export function Changes({ current, past, readings: initialReadings }: { current: CompetitorChanges[]; past: CompetitorChanges[]; readings: Readings }) {
  const readings = useReadings(initialReadings);
  // Opens on the competitor that needs the most, with its first change on the right, so there
  // is something to read from the start. On a phone the list is still what shows first.
  const [first] = current.filter(({ total }) => total > 0);
  const [openCompetitor, setOpenCompetitor] = useState<string | null>(first?.key ?? null);
  const [picked, setPicked] = useState<{ id: number | null; opened: boolean }>({ id: first?.changes[0]?.id ?? null, opened: false });
  const selectedId = picked.id;
  const [showPast, setShowPast] = useState(false);
  /** Marked here, before the page is read again. */
  const [marked, setMarked] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [error, setError] = useState<string | null>(null);

  const isRead = (alert: Alert) => marked.get(alert.id) ?? alert.is_read;
  const waits = (alert: Alert) => needsAttention({ ...alert, is_read: isRead(alert) });
  const waiting = (group: CompetitorChanges) => group.changes.filter(waits).length + group.waitingBeyond;
  const group = [...current, ...past].find(({ changes }) => changes.some(({ id }) => id === selectedId));
  const selected = group?.changes.find(({ id }) => id === selectedId) ?? null;

  const goBack = () => {
    const from = selectedId;
    setPicked((now) => ({ ...now, opened: false }));
    // Once the list is on the page again.
    requestAnimationFrame(() => from !== null && document.getElementById(changeRowId(from))?.focus());
  };

  const toggleRead = async (alert: Alert) => {
    const before = isRead(alert);
    const mark = (read: boolean) => setMarked((prev) => new Map(prev).set(alert.id, read));
    setError(null);
    mark(!before);
    const result = await (before ? markAlertUnread : markAlertRead)(alert.id);
    if (result.ok) return;
    // Put it back rather than show something that was not saved.
    mark(before);
    setError(result.error ?? "Couldn't save that. Try again.");
  };

  const list = (groups: CompetitorChanges[]) =>
    groups.map((one) => (
      <CompetitorLine
        key={one.key}
        group={one}
        waiting={waiting(one)}
        waits={waits}
        open={openCompetitor === one.key}
        onToggle={() => {
          const opening = openCompetitor !== one.key;
          setOpenCompetitor(opening ? one.key : null);
          // What is on the right belongs to the competitor just opened. Closing one leaves it there to read.
          if (opening) setPicked({ id: one.changes[0]?.id ?? null, opened: false });
        }}
        selectedId={selectedId}
        onSelect={(id) => setPicked({ id, opened: true })}
      />
    ));

  return (
    <>
      {error ? <Notice>{error}</Notice> : null}
      <Split
        list={
          <div className="p-2">
            <p className="eyebrow px-3 pb-1.5 pt-3">What changed</p>
            <ul>{list(current)}</ul>
            {past.length > 0 ? (
              <div className="mt-2 border-t border-border pt-2">
                <button type="button" aria-expanded={showPast} onClick={() => setShowPast(!showPast)} className={`${ROW} text-base text-ink-muted`}>
                  <span className="flex-1">{plural(past.length, "competitor")} you no longer follow</span>
                  <OpenMark open={showPast} />
                </button>
                {showPast ? <ul>{list(past)}</ul> : null}
              </div>
            ) : null}
          </div>
        }
        picked={selected?.id ?? null}
        opened={picked.opened && selected !== null}
        onBack={goBack}
        back="All changes"
        label="The change you opened"
        empty={
          <div className="max-w-sm">
            <IconTile hue="green" className="mx-auto mb-4 size-11 rounded-lg">
              <Icon name="play" className="size-6" />
            </IconTile>
            <p className="text-lg font-semibold text-ink">No changes yet</p>
            <p className="mt-1">Each check is compared with the last. Run another to see what moved.</p>
            <Link href="/competitors" className={`mt-5 ${buttonClass({ tone: "green" })}`}>
              Go to Run now
            </Link>
          </div>
        }
      >
        {selected ? (
          <AlertReading
            alert={{ ...selected, is_read: isRead(selected) }}
            reading={readings.of(selected.id)}
            history={group?.changes ?? []}
            onToggleRead={() => void toggleRead(selected)}
          />
        ) : null}
      </Split>
    </>
  );
}

function CompetitorLine({
  group,
  waiting,
  waits,
  open,
  onToggle,
  selectedId,
  onSelect,
}: {
  group: CompetitorChanges;
  waiting: number;
  waits: (alert: Alert) => boolean;
  open: boolean;
  onToggle: () => void;
  selectedId: number | null;
  onSelect: (id: number) => void;
}) {
  const { name, status, changes, total, latestAt, firstCheckProducts } = group;

  const label = (
    <>
      <Avatar name={name} className="size-9 text-xs" />
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 text-base font-semibold leading-snug text-ink">{name}</span>
        <span className="mt-0.5 block text-sm text-ink-muted">
          {status === "paused" ? "Paused · " : ""}
          {total > 0 ? (
            <>
              {plural(total, "change")} · {latestAt ? <TimeAgo iso={latestAt} /> : null}
            </>
          ) : firstCheckProducts ? (
            `No changes yet · ${plural(firstCheckProducts, "product")} watched`
          ) : (
            "No changes yet"
          )}
        </span>
      </span>
    </>
  );

  // Nothing to open here, so the line leads to the competitor itself.
  if (total === 0) {
    return (
      <li>
        <Link href="/competitors" className={ROW}>
          {label}
          <Chevron className="size-4 shrink-0 -rotate-90 text-ink-faint" />
        </Link>
      </li>
    );
  }

  return (
    <li>
      <button type="button" aria-expanded={open} onClick={onToggle} className={ROW}>
        {label}
        {waiting > 0 && status !== "past" ? (
          <span className="tabular min-w-6 shrink-0 rounded-sm bg-red-soft px-1.5 py-0.5 text-center text-xs font-semibold text-red-ink">
            <span aria-hidden>{waiting}</span>
            <span className="sr-only">{`${waiting} to look at`}</span>
          </span>
        ) : null}
        <OpenMark open={open} />
      </button>

      {open ? (
        <div className="animate-appear pb-3 pl-3">
          <ul>
            {changes.map((alert) => (
              <li key={alert.id}>
                <ChangeRow alert={alert} bold={waits(alert)} selected={selectedId === alert.id} onSelect={() => onSelect(alert.id)} />
              </li>
            ))}
          </ul>
          {total > changes.length ? (
            <Link href={`/alerts?competitor=${encodeURIComponent(name)}`} className={`inline-block px-3 py-2 text-base ${textLink}`}>
              See all {total}
            </Link>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}
