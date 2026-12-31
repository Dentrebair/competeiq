"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";

import { requestBlueprint, startMonitoringRivals } from "@/app/actions/blueprint";
import { DemandTable, OffersTable, OwnPositions, PriceMapTable } from "@/components/blueprint/comparison";
import { LaunchPlanSection } from "@/components/blueprint/launch-plan";
import { DraftTabs } from "@/components/channels/channel-drafts";
import { useDraftStore } from "@/components/channels/use-channel-drafts";
import { PageBody, Panel, PanelHeading } from "@/components/page-header";
import { Button, textLink } from "@/components/ui/button";
import { Fold } from "@/components/ui/fold";
import type { Hue } from "@/components/ui/hue";
import type { IconName } from "@/components/ui/icon";
import { ErrorText } from "@/components/ui/notice";
import type { BlueprintReport, RivalReport } from "@/lib/blueprint/report";
import { formatDayKey, listInWords, utcDayKey } from "@/lib/format";
import { isSelling, type BusinessStage, type SalesChannel } from "@/lib/merchant-profile";
import { createClient } from "@/lib/supabase/client";
import type { Blueprint, ChannelDraft } from "@/lib/types/database";

/** A competitor being followed, and how many products its last finished check read. */
export type BlueprintCompetitor = { id: string; name: string; products: number | null };

/** Below this, price ranges say more about what was read than about the store. */
const ENOUGH_PRODUCTS = 50;

export function BlueprintView({
  stage,
  channels,
  competitors,
  building,
  failure,
  ready,
  drafts,
}: {
  stage: BusinessStage;
  channels: SalesChannel[];
  competitors: BlueprintCompetitor[];
  /** One is being built right now. */
  building: boolean;
  /** Why the newest attempt gave nothing. */
  failure: string | null;
  ready: Blueprint | null;
  drafts: ChannelDraft[];
}) {
  const router = useRouter();
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // The worker fills the row in from outside this session. The page is read again when it
  // does, rather than trusting a large report to fit in a live message.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel("blueprints")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "blueprints" }, (payload) => {
        if ((payload.new as Partial<Blueprint>).status !== "generating") setNotice(null);
        router.refresh();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [router]);

  const build = () =>
    startTransition(async () => {
      setProblem(null);
      const result = await requestBlueprint();
      setProblem(result.error);
      setNotice(result.notice);
      if (!result.error) router.refresh();
    });

  const checked = competitors.filter((c) => c.products);
  const busy = pending || building;

  return (
    <PageBody>
      <Panel className="p-5 sm:p-6">
        <PanelHeading
          icon="competitors"
          hue="blue"
          label="The comparison"
          title={ready ? "What was compared" : "Compare the stores you follow"}
          description={`${ready?.generated_at ? `Built ${formatDayKey(utcDayKey(ready.generated_at))}. ` : ""}Uses what their last check already read, so their stores are not checked again.`}
          aside={
            checked.length ? (
              <Button variant={ready ? "soft" : "solid"} tone="blue" onClick={build} disabled={busy}>
                {busy ? "Building…" : ready ? "Build again" : "Build my Blueprint"}
              </Button>
            ) : null
          }
        />
        <div aria-live="polite">
          {busy ? <p className="mt-3 text-base text-ink-muted">Comparing products and reading their public pages. This page updates by itself when it is done.</p> : null}
          {notice ? <p className="mt-2 text-base text-ink">{notice}</p> : null}
        </div>
        <ErrorText className="mt-3">{busy ? null : (problem ?? failure)}</ErrorText>
        {ready?.report ? <Compared report={ready.report} /> : <BeforeBuilding competitors={competitors} />}
      </Panel>
      {ready?.report ? <Report key={ready.id} blueprint={ready} report={ready.report} stage={stage} channels={channels} drafts={drafts} /> : null}
    </PageBody>
  );
}

function BeforeBuilding({ competitors }: { competitors: BlueprintCompetitor[] }) {
  if (competitors.length === 0) {
    return (
      <p className="mt-4 text-base text-ink">
        First, <Link href="/store-setup" className={textLink}>find competitors in Store setup</Link> and choose how many of their products to read.
      </p>
    );
  }
  const small = competitors.filter((c) => c.products && c.products < ENOUGH_PRODUCTS);
  return (
    <div className="mt-4">
      <ul className="divide-y divide-border rounded-xl bg-surface-sunken text-base">
        {competitors.map((c) => (
          <li key={c.id} className="flex flex-wrap justify-between gap-2 px-4 py-2.5">
            <span className="font-medium text-ink">{c.name}</span>
            <span className="tabular text-ink-muted">{c.products ? `${c.products} ${c.products === 1 ? "product" : "products"} read` : "No finished check yet"}</span>
          </li>
        ))}
      </ul>
      {small.length || competitors.some((c) => !c.products) ? (
        <p className="mt-3 text-base text-ink-muted">
          {small.length ? `You can build with any number, but price ranges mean more with ${ENOUGH_PRODUCTS} products or more from each store. ` : ""}
          Change the number or run a check on <Link href="/competitors" className={textLink}>Competitors</Link>.
        </p>
      ) : null}
    </div>
  );
}

const STATE_TEXT: Record<RivalReport["state"], string> = { whole: "whole store", partial: "part of the store", unread: "not compared" };

function Compared({ report }: { report: BlueprintReport }) {
  return (
    <>
      <ul className="mt-4 flex flex-wrap gap-2">
        {report.rivals.map((rival) => (
          <li key={rival.id} className="rounded-xl bg-surface-sunken px-4 py-2.5 text-sm text-ink-muted">
            <span className="block text-base font-semibold text-ink">{rival.name}</span>
            {rival.figures ? `${rival.figures.products} ${rival.figures.products === 1 ? "product" : "products"}, ` : ""}
            {STATE_TEXT[rival.state]}
            {rival.checked_at && rival.figures ? `, checked ${formatDayKey(utcDayKey(rival.checked_at))}` : ""}
          </li>
        ))}
      </ul>
      <div className="mt-4 rounded-xl bg-amber-wash p-4">
        <h3 className="text-base font-semibold text-ink">What this can&apos;t tell you</h3>
        <ul className="mt-1.5 list-disc space-y-1 pl-5 text-base text-ink-muted">
          {report.caveats.map((caveat) => (
            <li key={caveat}>{caveat}</li>
          ))}
        </ul>
      </div>
    </>
  );
}

function Section({ label, title, icon, hue, description, children }: { label: string; title: string; icon: IconName; hue: Hue; description?: string; children: ReactNode }) {
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeading icon={icon} hue={hue} label={label} title={title} description={description} className="mb-4" />
      {children}
    </Panel>
  );
}

function Report({
  blueprint,
  report,
  stage,
  channels,
  drafts,
}: {
  blueprint: Blueprint;
  report: BlueprintReport;
  stage: BusinessStage;
  channels: SalesChannel[];
  drafts: ChannelDraft[];
}) {
  const store = useDraftStore(drafts);
  const selling = isSelling(stage);
  // Only a store that was read has a starting point for the next check to compare with.
  const watchable = report.rivals.filter((rival) => rival.figures).map((rival) => rival.name);
  return (
    <>
      <Section icon="blueprint" hue="orange" label="Price map" title="Where there is room" description="How many products each store has at each price. Open means none had one there: that can be room, or a price nobody buys at.">
        {report.rows.length ? <PriceMapTable report={report} /> : <p className="text-base text-ink-muted">No prices could be grouped by category.</p>}
      </Section>

      <Section
        icon="calendar"
        hue="purple"
        label="The plan"
        title={selling ? "Your next 30 days" : "Your first 30 days"}
        description={selling ? "One offer to improve, built around what you already sell." : "One clear offer to start with."}
      >
        <LaunchPlanSection blueprint={blueprint} selling={selling} />
        <div className="mt-6 border-t border-border pt-5">
          <h3 className="mb-1 text-base font-semibold text-ink">Ready-to-use text</h3>
          <DraftTabs subject={{ blueprintId: blueprint.id }} profile={{ stage, active_channels: channels }} store={store} />
        </div>
      </Section>

      <Fold card icon="bag" hue="pink" title="Offers and prices">
        <p className="mb-4 text-base text-ink-muted">Prices are for each product&apos;s cheapest size.</p>
        <OffersTable report={report} />
        <OwnPositions report={report} />
      </Fold>

      <Fold card icon="eye" hue="teal" title="Demand hints and websites">
        <p className="mb-4 text-base text-ink-muted">Hints, not sales figures. Not seen means it was not on the home page, not that the store never does it.</p>
        <DemandTable report={report} />
      </Fold>

      <KeepWatching blueprintId={blueprint.id} rivals={watchable} />
    </>
  );
}

/**
 * From one look to being told about changes. It costs the owner Apify credit every day, so
 * the first press only says what will happen, and the second does it.
 */
function KeepWatching({ blueprintId, rivals }: { blueprintId: string; rivals: string[] }) {
  const [asked, setAsked] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; error?: string; notice?: string } | null>(null);
  const [pending, startTransition] = useTransition();
  if (rivals.length === 0) return null;

  const names = listInWords(rivals);
  const begin = () => startTransition(async () => setResult(await startMonitoringRivals(blueprintId)));

  return (
    <Section icon="clock" hue="green" label="What comes next" title="Keep watching these stores" description="A Blueprint is one look. Automatic checks tell you when they change a price, run a sale or sell out.">
      {result?.ok ? (
        <div role="status" className="text-base text-ink">
          <p className="font-medium">Automatic checks are on. What has already been read is the starting point, so you will only hear about new changes.</p>
          {result.notice ? <p className="mt-1 text-ink-muted">{result.notice}</p> : null}
        </div>
      ) : asked ? (
        <>
          <p className="max-w-[75ch] text-base text-ink">
            {names} will be checked once a day, at midnight UTC. Each check uses your Apify credit. You can switch it off again for any store on Competitors.
          </p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Button tone="green" onClick={begin} disabled={pending}>
              {pending ? "Switching on…" : "Turn on daily checks"}
            </Button>
            <Button variant="soft" onClick={() => setAsked(false)} disabled={pending}>
              Not now
            </Button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          <Button variant="soft" tone="green" icon="play" onClick={() => setAsked(true)}>Start monitoring these stores</Button>
          <Link href="/competitors" className={`text-base ${textLink}`}>
            Choose store by store
          </Link>
        </div>
      )}
      <ErrorText className="mt-3">{result?.error}</ErrorText>
    </Section>
  );
}
