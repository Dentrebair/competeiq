"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";

import { requestBlueprint } from "@/app/actions/blueprint";
import { DemandTable, OffersTable, OwnPositions, PriceMapTable } from "@/components/blueprint/comparison";
import { LaunchPlanSection } from "@/components/blueprint/launch-plan";
import { DraftTabs } from "@/components/channels/channel-drafts";
import { useDraftStore } from "@/components/channels/use-channel-drafts";
import { Panel, PanelHeading } from "@/components/page-header";
import type { BlueprintReport, RivalReport } from "@/lib/blueprint/report";
import { formatDayKey, utcDayKey } from "@/lib/format";
import { isSelling, type BusinessStage, type SalesChannel } from "@/lib/merchant-profile";
import { createClient } from "@/lib/supabase/client";
import type { Blueprint, ChannelDraft } from "@/lib/types/database";

/** A competitor being followed, and how many products its last finished check read. */
export type BlueprintCompetitor = { id: string; name: string; products: number | null };

/** Below this, price ranges say more about what was read than about the store. */
const ENOUGH_PRODUCTS = 50;

const button = "rounded-lg bg-solid px-4 py-2.5 text-base font-medium text-solid-ink transition-colors hover:bg-solid-hover disabled:opacity-50";
const link = "font-medium text-accent underline-offset-4 hover:underline";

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
    <div className="flex flex-col gap-4 px-8">
      <Panel className="p-6">
        <PanelHeading
          eyebrow={ready?.generated_at ? `Built ${formatDayKey(utcDayKey(ready.generated_at))}` : "Launch Blueprint"}
          title={ready ? "What was compared" : "Compare the stores you follow"}
          description="Uses what each competitor's last check already read. Building it does not check their stores again."
          aside={
            checked.length ? (
              <button type="button" onClick={build} disabled={busy} className={button}>
                {busy ? "Building…" : ready ? "Build again" : "Build my Blueprint"}
              </button>
            ) : null
          }
        />
        <div aria-live="polite">
          {busy ? <p className="mt-3 text-base text-ink-muted">Comparing products and reading their public pages. This page updates by itself when it is done.</p> : null}
          {notice ? <p className="mt-2 text-base text-ink">{notice}</p> : null}
        </div>
        {!busy && (problem ?? failure) ? (
          <p role="alert" className="mt-3 text-base text-sev-critical">
            {problem ?? failure}
          </p>
        ) : null}
        {ready?.report ? <Compared report={ready.report} /> : <BeforeBuilding competitors={competitors} />}
      </Panel>
      {ready?.report ? <Report key={ready.id} blueprint={ready} report={ready.report} stage={stage} channels={channels} drafts={drafts} /> : null}
    </div>
  );
}

function BeforeBuilding({ competitors }: { competitors: BlueprintCompetitor[] }) {
  if (competitors.length === 0) {
    return (
      <p className="mt-4 text-base text-ink">
        First, <Link href="/store-setup" className={link}>find competitors in Store setup</Link> and choose how many of their products to read.
      </p>
    );
  }
  const small = competitors.filter((c) => c.products && c.products < ENOUGH_PRODUCTS);
  return (
    <div className="mt-4">
      <ul className="divide-y divide-border rounded-lg border border-border text-base">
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
          Change the number or run a check on <Link href="/competitors" className={link}>Competitors</Link>.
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
          <li key={rival.id} className="rounded-lg border border-border bg-surface-sunken px-3 py-2 text-sm text-ink-muted">
            <span className="block text-base font-semibold text-ink">{rival.name}</span>
            {rival.figures ? `${rival.figures.products} ${rival.figures.products === 1 ? "product" : "products"}, ` : ""}
            {STATE_TEXT[rival.state]}
            {rival.checked_at && rival.figures ? `, checked ${formatDayKey(utcDayKey(rival.checked_at))}` : ""}
          </li>
        ))}
      </ul>
      <div className="mt-4 rounded-lg border border-border bg-surface-sunken p-4">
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

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Panel className="p-6">
      <PanelHeading title={title} description={description} className="mb-4" />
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
  return (
    <>
      <Section title="Offers and prices" description="Prices are for each product's cheapest size.">
        <OffersTable report={report} />
        <OwnPositions report={report} />
      </Section>

      <Section title="Price map" description="How many products each store has at each price. Open means none of these stores had one there. That can be room, or a price nobody buys at.">
        {report.rows.length ? <PriceMapTable report={report} /> : <p className="text-base text-ink-muted">No prices could be grouped by category.</p>}
      </Section>

      <Section title="Demand hints and websites" description="Hints, not sales figures. Not seen means it was not on the home page, not that the store never does it.">
        <DemandTable report={report} />
      </Section>

      <Section
        title={selling ? "Your next 30 days" : "Your first 30 days"}
        description={selling ? "One offer to improve, built around what you already sell." : "One clear offer to start with."}
      >
        <LaunchPlanSection blueprint={blueprint} selling={selling} />
        <DraftTabs subject={{ blueprintId: blueprint.id }} profile={{ stage, active_channels: channels }} store={store} className="mt-6 border-t border-border pt-5" />
      </Section>

      <Section title="Keep watching these stores">
        <p className="max-w-[75ch] text-base text-ink">
          A Blueprint is one look. To hear when they change a price, run a sale or sell out, turn on automatic checks for each store. They are off until you do, and
          they compare against what has already been read.
        </p>
        <Link href="/competitors" className={`mt-3 inline-block text-base ${link}`}>
          Choose which stores to check automatically
        </Link>
      </Section>
    </>
  );
}
