"use client";

import { useMemo, useState } from "react";

import type { CompetitorRow } from "@/components/competitors/shared";
import { isReported } from "@/lib/signal-coverage";
import { Button } from "@/components/ui/button";
import { SignalIcon } from "@/components/ui/chips";
import { Dialog } from "@/components/ui/dialog";
import { Notice } from "@/components/ui/notice";
import { SIGNAL_TYPE_LABELS, type SignalType } from "@/lib/signals";

/**
 * The picker Run Now opens before it enqueues anything. Only enabled, live
 * signals are offered — a coming_soon or disabled signal produces nothing
 * from a scrape regardless of whether it's "selected".
 */
export function RunNowDialog({
  competitor,
  pending,
  error,
  onCancel,
  onConfirm,
}: {
  competitor: CompetitorRow;
  pending: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: (signalTypes: SignalType[]) => void;
}) {
  const selectable = useMemo(
    () => competitor.configs.filter((c) => isReported(c, competitor)),
    [competitor],
  );
  const [selected, setSelected] = useState<Set<SignalType>>(
    () => new Set(selectable.map((c) => c.signal_type)),
  );

  const toggle = (type: SignalType) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  };

  return (
    <Dialog label={`Run now for ${competitor.name}`} onClose={onCancel}>
      <h2 className="text-xl font-bold text-ink">
        Run now for {competitor.name}
      </h2>
      <p className="mt-2 text-base text-ink-muted">
        Choose which signals to check for on this run.
      </p>

      {error ? (
        <Notice tone="warning" className="mt-4">
          {error}
        </Notice>
      ) : null}

      <div className="mt-4 flex flex-col gap-2">
        {selectable.length === 0 ? (
          <p className="text-sm text-ink-faint">
            No signals are enabled for this competitor yet. Enable one in Manage monitoring
            first.
          </p>
        ) : (
          selectable.map((c) => (
            <label
              key={c.signal_type}
              className="flex cursor-pointer items-center gap-3 rounded-lg border border-border px-3 py-2.5 transition-colors hover:bg-surface-sunken"
            >
              <input
                type="checkbox"
                checked={selected.has(c.signal_type)}
                onChange={() => toggle(c.signal_type)}
                className="size-4 rounded border-border-strong accent-accent"
              />
              <SignalIcon type={c.signal_type} className="size-4 text-ink-muted" />
              <span className="text-base font-medium text-ink">
                {SIGNAL_TYPE_LABELS[c.signal_type]}
              </span>
            </label>
          ))
        )}
      </div>

      <div className="mt-6 flex justify-end gap-3">
        <Button variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={pending || selected.size === 0} onClick={() => onConfirm([...selected])}>
          {pending
            ? "Starting…"
            : `Run ${selected.size === selectable.length ? "all" : selected.size}`}
        </Button>
      </div>
    </Dialog>
  );
}

export function DeleteDialog({
  competitor,
  deleting,
  onCancel,
  onConfirm,
}: {
  competitor: CompetitorRow;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog label={`Delete ${competitor.name}?`} onClose={onCancel}>
      <h2 className="text-xl font-bold text-ink">
        Delete {competitor.name}?
      </h2>
      <p className="mt-2 text-base text-ink-muted">
        This stops monitoring and removes it from your list for good. Its past alerts are kept.
      </p>
      <div className="mt-6 flex justify-end gap-3">
        <Button variant="outline" disabled={deleting} onClick={onCancel}>
          Cancel
        </Button>
        <Button variant="danger" disabled={deleting} onClick={onConfirm}>
          {deleting ? "Deleting…" : "Delete for good"}
        </Button>
      </div>
    </Dialog>
  );
}
