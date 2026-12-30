"use client";

import { useState, useTransition, type FormEvent } from "react";

import { setAutomaticChecks, setFacebookPage, updateSignalConfig, type CompetitorActionState } from "@/app/actions/competitors";
import { CADENCE_CHOICES, cadenceLabel, type CompetitorRow } from "@/components/competitors/shared";
import { TimeAgo } from "@/components/time-ago";
import { Button } from "@/components/ui/button";
import { SignalIcon } from "@/components/ui/chips";
import { Field, Input, Select, Switch } from "@/components/ui/field";
import { ErrorText } from "@/components/ui/notice";
import { automaticCadence } from "@/lib/scheduling";
import { SIGNAL_TYPE_LABELS, isSignalLive, type SignalType } from "@/lib/signals";
import { AUTOMATIC_CHECK_HOURS } from "@/lib/quotas";
import type { SignalConfig } from "@/lib/types/database";

export function SignalRow({
  competitorId,
  signal,
  config,
  onChanged,
  autoCheck,
  note,
}: {
  competitorId: string;
  signal: SignalType;
  /** Why this signal reports nothing even when it is switched on. */
  note?: string;
  config: SignalConfig | undefined;
  onChanged: (state: CompetitorActionState) => void;
  /** How often only means something while automatic checks are on. */
  autoCheck: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useState<{
    enabled: boolean;
    hours: number;
  } | null>(null);
  const [errorOpen, setErrorOpen] = useState(false);

  // Two different absences, and they need different words.
  //
  // "Coming soon" means no workflow can produce this signal yet, so the toggle
  // is dead regardless of the row behind it — see SIGNAL_AVAILABILITY. A live
  // switch here would read as coverage and quietly become a blind spot.
  //
  // "Not provisioned" means the pipeline supports it but this competitor has no
  // config row, which is a different fix.
  if (!isSignalLive(signal) || !config) {
    const comingSoon = !isSignalLive(signal);
    return (
      <div className="hatched flex items-center justify-between gap-3 rounded-xl border border-border px-4 py-3.5">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-base font-medium text-ink-muted">
            <SignalIcon type={signal} className="size-4" />
            {SIGNAL_TYPE_LABELS[signal]}
          </p>
          <p className="mt-0.5 text-sm text-ink-faint">
            {comingSoon
              ? "Coming soon · not collected yet"
              : "Not set up for this competitor"}
          </p>
        </div>
        <Switch
          checked={false}
          disabled
          onChange={() => {}}
          label={SIGNAL_TYPE_LABELS[signal]}
        />
      </div>
    );
  }

  const enabled = optimistic?.enabled ?? config.enabled;
  const hours = Math.max(optimistic?.hours ?? config.frequency_hours, AUTOMATIC_CHECK_HOURS);

  const patch = (next: { enabled?: boolean; frequency_hours?: number }) => {
    setOptimistic({
      enabled: next.enabled ?? enabled,
      hours: next.frequency_hours ?? hours,
    });
    startTransition(async () => {
      const result = await updateSignalConfig(competitorId, signal, next);
      onChanged(result);
      // Roll back to whatever the server has if the write was rejected — a
      // toggle that stays flipped after a failed save is a lie about what is
      // being collected.
      if (!result.ok) setOptimistic(null);
    });
  };

  return (
    <div
      className={`rounded-xl border border-border px-4 py-3.5 transition-opacity ${
        pending ? "opacity-70" : ""
      }`}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-base font-medium text-ink">
            <SignalIcon type={signal} className="size-4" />
            {SIGNAL_TYPE_LABELS[signal]}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-2">
            {autoCheck ? (
              <Select
                label={`How often to check ${SIGNAL_TYPE_LABELS[signal]}`}
                value={hours}
                disabled={!enabled}
                onChange={(event) =>
                  patch({ frequency_hours: Number(event.target.value) })
                }
              >
                {CADENCE_CHOICES.map((choice) => (
                  <option key={choice} value={choice}>
                    {cadenceLabel(choice)}
                  </option>
                ))}
              </Select>
            ) : null}
            {config.last_error ? (
              <button
                type="button"
                onClick={() => setErrorOpen((open) => !open)}
                aria-expanded={errorOpen}
                className="max-w-48 truncate text-sm text-sev-critical underline decoration-dotted underline-offset-2 hover:text-sev-critical"
              >
                {errorOpen ? "Hide error" : "Failed, why?"}
              </button>
            ) : config.last_run_at ? (
              <span className="text-sm text-ink-faint">
                ran <TimeAgo iso={config.last_run_at} />
              </span>
            ) : (
              <span className="text-sm text-ink-faint">not run yet</span>
            )}
          </div>
        </div>
        <Switch
          checked={enabled}
          onChange={(next) => patch({ enabled: next })}
          label={SIGNAL_TYPE_LABELS[signal]}
        />
      </div>
      {note ? <p className="mt-2 text-sm text-ink-muted">{note}</p> : null}
      {errorOpen && config.last_error ? (
        <p className="mt-2 rounded-lg bg-sev-critical-wash px-3 py-2 text-sm text-sev-critical">
          {config.last_error}
        </p>
      ) : null}
    </div>
  );
}

/** Off for every competitor until the owner decides the checks are worth paying for. */
export function AutomaticChecks({
  competitor,
  configs,
  onChanged,
}: {
  competitor: CompetitorRow;
  configs: SignalConfig[];
  onChanged: (state: CompetitorActionState) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const on = optimistic ?? competitor.auto_check;
  const hours = automaticCadence({ active: true, auto_check: on }, configs);

  return (
    <div className={`mt-4 flex items-center justify-between gap-4 rounded-xl border border-border p-5 ${pending ? "opacity-70" : ""}`}>
      <div className="min-w-0">
        <p className="text-base font-medium text-ink">Automatic checks</p>
        <p className="mt-1 max-w-xl text-sm text-ink-muted">
          {!on
            ? "Off. This store is checked only when you press Run now."
            : hours === null
              ? "On, but every signal below is switched off, so nothing is checked."
              : `On: ${cadenceLabel(hours).toLowerCase()}, at midnight UTC. Each check uses your Apify credit. If something important changed, you are told, and AI writes a briefing at 06:00 UTC.`}
        </p>
      </div>
      <Switch
        checked={on}
        disabled={pending}
        label={`Automatic checks for ${competitor.name}`}
        onChange={(next) => {
          setOptimistic(next);
          startTransition(async () => {
            const result = await setAutomaticChecks(competitor.id, next);
            onChanged(result);
            if (!result.ok) setOptimistic(null);
          });
        }}
      />
    </div>
  );
}

/**
 * Where their ads are looked up. Optional: without it the page is looked for on their website,
 * and an alert that couldn't check says so.
 */
export function FacebookPage({ competitor }: { competitor: CompetitorRow }) {
  const [saved, setSaved] = useState(competitor.facebook_page_url ?? "");
  const [value, setValue] = useState(saved);
  const [result, setResult] = useState<CompetitorActionState | null>(null);
  const [pending, startTransition] = useTransition();

  const save = (event: FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      const next = await setFacebookPage(competitor.id, value);
      setResult(next);
      if (next.ok) setSaved(value);
    });
  };

  return (
    <form onSubmit={save} className="mt-4 rounded-xl border border-border p-5">
      <Field
        id={`facebook-${competitor.id}`}
        label="Their Facebook page (optional)"
        hint="When they start a sale or sell out, we check Meta's public Ad Library to see whether they are advertising it. If you leave this empty, we look for the page on their website."
      >
        <div className="flex max-w-xl flex-wrap gap-2">
          <Input
            id={`facebook-${competitor.id}`}
            inputMode="url"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            placeholder="facebook.com/theirbrand"
            className="flex-1 basis-56"
          />
          <Button type="submit" variant="outline" disabled={pending || value.trim() === saved.trim()}>
            {pending ? "Saving…" : "Save"}
          </Button>
        </div>
      </Field>
      <ErrorText className="mt-2">{result?.error}</ErrorText>
      {result?.ok ? (
        <p role="status" className="mt-2 text-sm text-ink-muted">
          Saved. It is used the next time their ads are checked.
        </p>
      ) : null}
    </form>
  );
}
