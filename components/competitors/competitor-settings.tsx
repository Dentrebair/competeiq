"use client";

import { useState, useTransition, type FormEvent, type ReactNode } from "react";

import { deleteCompetitor, setAutomaticChecks, setCompetitorActive, setFacebookPage, updateSignalConfig, type CompetitorActionState } from "@/app/actions/competitors";
import { ProductScopeEditor } from "@/components/competitors/product-scope";
import { CADENCE_CHOICES, cadenceLabel, watchTitle, type CompetitorRow } from "@/components/competitors/shared";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Switch } from "@/components/ui/field";
import { SignalTile } from "@/components/ui/chips";
import { Icon, IconTile } from "@/components/ui/icon";
import { ErrorText } from "@/components/ui/notice";
import { scopeGap } from "@/lib/monitoring-scope";
import { AUTOMATIC_CHECK_HOURS } from "@/lib/quotas";
import { automaticCadence } from "@/lib/scheduling";
import { SIGNAL_TYPES, isSignalLive, type SignalType } from "@/lib/signals";
import type { SignalConfig } from "@/lib/types/database";

type Changed = (state: CompetitorActionState) => void;

/** What to watch at one competitor, how often, and leaving it. One block for each question. */
export function CompetitorSettings({ competitor, configs, onChanged }: { competitor: CompetitorRow; configs: SignalConfig[]; onChanged: Changed }) {
  return (
    <div className="divide-y divide-border *:py-5 *:first:pt-1 *:last:pb-0">
      <ProductScopeEditor key={competitor.scope_version} competitor={competitor} onSaved={onChanged} />
      <section aria-label="What to watch">
        <h3 className="text-base font-semibold text-ink">What to watch</h3>
        <ul className="mt-1">
          {SIGNAL_TYPES.filter(isSignalLive).map((signal) => (
            <SignalRow
              key={signal}
              competitorId={competitor.id}
              signal={signal}
              config={configs.find((config) => config.signal_type === signal)}
              onChanged={onChanged}
              autoCheck={competitor.auto_check}
              note={scopeGap(signal, competitor.scope_mode)}
            />
          ))}
        </ul>
        <p className="mt-2 text-sm text-ink-muted">Ads, reviews, website changes and newsletters are coming later.</p>
      </section>
      <AutomaticChecks competitor={competitor} configs={configs} onChanged={onChanged} />
      <FacebookPage competitor={competitor} />
      <Leave competitor={competitor} onChanged={onChanged} />
    </div>
  );
}

/** What it is on the left, the switch on the right. */
const SwitchLine = ({ tile, title, detail, children }: { tile: ReactNode; title: ReactNode; detail?: ReactNode; children: ReactNode }) => (
  <div className="flex items-center gap-3">
    {tile}
    <div className="min-w-0 flex-1">
      <p className="text-base font-medium text-ink">{title}</p>
      {detail ? <p className="max-w-xl text-sm text-ink-muted">{detail}</p> : null}
    </div>
    <div className="flex shrink-0 items-center gap-3">{children}</div>
  </div>
);

function SignalRow({
  competitorId,
  signal,
  config,
  onChanged,
  autoCheck,
  note,
}: {
  competitorId: string;
  signal: SignalType;
  config: SignalConfig | undefined;
  onChanged: Changed;
  /** How often only means something while automatic checks are on. */
  autoCheck: boolean;
  /** Why this reports nothing even when it is switched on. */
  note: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const [saving, setSaving] = useState<{ enabled: boolean; hours: number } | null>(null);
  const label = watchTitle(signal);

  const enabled = saving?.enabled ?? config?.enabled ?? false;
  const hours = Math.max(saving?.hours ?? config?.frequency_hours ?? 0, AUTOMATIC_CHECK_HOURS);
  const save = (next: { enabled?: boolean; frequency_hours?: number }) => {
    setSaving({ enabled: next.enabled ?? enabled, hours: next.frequency_hours ?? hours });
    startTransition(async () => {
      const result = await updateSignalConfig(competitorId, signal, next);
      onChanged(result);
      // A switch that stays flipped after a failed save is wrong about what is being watched.
      if (!result.ok) setSaving(null);
    });
  };

  return (
    <li className="py-2.5">
      <SwitchLine tile={<SignalTile type={signal} />} title={label} detail={config ? note && `${note}.` : "Not set up for this competitor."}>
        {autoCheck && enabled ? (
          <Select label={`How often to check ${label}`} value={hours} disabled={pending} onChange={(event) => save({ frequency_hours: Number(event.target.value) })}>
            {CADENCE_CHOICES.map((choice) => (
              <option key={choice} value={choice}>
                {cadenceLabel(choice)}
              </option>
            ))}
          </Select>
        ) : null}
        <Switch checked={enabled} disabled={pending || !config} onChange={(next) => save({ enabled: next })} label={label} />
      </SwitchLine>
    </li>
  );
}

/** Off for every competitor until the owner decides the checks are worth paying for. */
function AutomaticChecks({ competitor, configs, onChanged }: { competitor: CompetitorRow; configs: SignalConfig[]; onChanged: Changed }) {
  const [pending, startTransition] = useTransition();
  const [saving, setSaving] = useState<boolean | null>(null);
  const on = saving ?? competitor.auto_check;
  const hours = automaticCadence({ active: true, auto_check: on }, configs);

  return (
    <section>
      <SwitchLine
        tile={
          <IconTile hue="green">
            <Icon name="clock" className="size-4" />
          </IconTile>
        }
        title="Automatic checks"
        detail={
          !on
            ? "Off. This store is checked only when you press Run now."
            : hours === null
              ? "On, but nothing above is switched on, so nothing is checked."
              : `On: ${cadenceLabel(hours).toLowerCase()}, at midnight UTC. Each check uses your Apify credit.`
        }
      >
        <Switch
          checked={on}
          disabled={pending}
          label={`Automatic checks for ${competitor.name}`}
          onChange={(next) => {
            setSaving(next);
            startTransition(async () => {
              const result = await setAutomaticChecks(competitor.id, next);
              onChanged(result);
              if (!result.ok) setSaving(null);
            });
          }}
        />
      </SwitchLine>
    </section>
  );
}

/** Where their ads are looked up. Without it the page is looked for on their website. */
function FacebookPage({ competitor }: { competitor: CompetitorRow }) {
  const [saved, setSaved] = useState(competitor.facebook_page_url ?? "");
  const [value, setValue] = useState(saved);
  const [result, setResult] = useState<CompetitorActionState | null>(null);
  const [pending, startTransition] = useTransition();
  const id = `facebook-${competitor.id}`;

  const save = (event: FormEvent) => {
    event.preventDefault();
    startTransition(async () => {
      const next = await setFacebookPage(competitor.id, value);
      setResult(next);
      if (next.ok) setSaved(value);
    });
  };

  return (
    <form onSubmit={save}>
      <Field id={id} label="Their Facebook page (optional)" hint="Helps us see whether they advertise a sale. If it's empty, we look for it on their website.">
        <div className="flex max-w-xl gap-2">
          <Input id={id} inputMode="url" value={value} onChange={(event) => setValue(event.target.value)} placeholder="facebook.com/theirbrand" className="flex-1" />
          <Button type="submit" variant="soft" tone="blue" disabled={pending || value.trim() === saved.trim()}>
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

/** Pausing keeps everything and can be undone with one press. Removing cannot, so it asks first. */
function Leave({ competitor, onChanged }: { competitor: CompetitorRow; onChanged: Changed }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const pause = () => startTransition(async () => onChanged(await setCompetitorActive(competitor.id, !competitor.active)));
  const remove = () =>
    startTransition(async () => {
      const result = await deleteCompetitor(competitor.id);
      if (result.ok) setAsking(false);
      else setError(result.error);
    });

  return (
    <section aria-label="Pause or remove" className="flex flex-wrap gap-2">
      <Button variant="soft" tone="amber" onClick={pause} disabled={pending}>
        {competitor.active ? "Pause" : "Resume"}
      </Button>
      <Button variant="soft" tone="red" onClick={() => setAsking(true)} disabled={pending}>
        Remove
      </Button>
      {asking ? (
        <Dialog
          label="Stop following"
          title={`Remove ${competitor.name}?`}
          onClose={() => setAsking(false)}
          footer={
            <>
              <Button variant="soft" disabled={pending} onClick={() => setAsking(false)}>
                Cancel
              </Button>
              <Button tone="red" disabled={pending} onClick={remove}>
                {pending ? "Removing…" : "Remove"}
              </Button>
            </>
          }
        >
          <p className="text-base text-ink">You stop following it for good. Its past alerts are kept.</p>
          <ErrorText className="mt-3">{error}</ErrorText>
        </Dialog>
      ) : null}
    </section>
  );
}
