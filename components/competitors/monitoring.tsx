"use client";

import { useState } from "react";

import { AddCompetitor } from "@/components/competitors/add-competitor";
import { CompetitorCard } from "@/components/competitors/competitor-card";
import type { CompetitorRow } from "@/components/competitors/shared";
import { PageBody, PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Empty } from "@/components/ui/empty";
import { Notice } from "@/components/ui/notice";

/** Everyone being followed, one card each, and a way to add another. */
export function Monitoring({
  competitors,
  maxCompetitors,
  pipelineLive,
  now,
}: {
  competitors: CompetitorRow[];
  /** What this brand may follow at once (supabase/36). */
  maxCompetitors: number;
  pipelineLive: boolean;
  /** Request time from the server, the reference point for the change history. */
  now: number;
}) {
  const [adding, setAdding] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const [added, setAdded] = useState<{ id: string; at: number } | null>(null);

  const openSlots = Math.max(0, maxCompetitors - competitors.length);
  const add = (variant: "solid" | "bright") =>
    openSlots ? (
      <Button variant={variant} icon="plus" onClick={() => setAdding(true)}>
        Add a competitor
      </Button>
    ) : null;

  return (
    <>
      <PageHeader
        place="competitors"
        subtitle={competitors.length ? `Following ${competitors.length} of ${maxCompetitors}.${openSlots ? "" : " Remove one to add another."}` : "Prices, sales and stock, checked when you say so."}
        actions={competitors.length ? add("bright") : null}
      />
      <PageBody>
        {warning ? <Notice tone="warning">{warning}</Notice> : null}
        {competitors.map((competitor) => (
          <CompetitorCard key={competitor.id} competitor={competitor} addedAt={added?.id === competitor.id ? added.at : null} pipelineLive={pipelineLive} now={now} />
        ))}
        {competitors.length === 0 ? (
          <Empty icon="competitors" hue="blue" title="Who do you want to watch?" action={add("solid")}>
            Add a store and choose how many of its products to follow. You&apos;ll hear when it changes a price, runs a sale or sells out.
          </Empty>
        ) : null}
      </PageBody>

      {adding ? (
        <Dialog label="New store to watch" title="Add a competitor" width="lg" onClose={() => setAdding(false)}>
          <AddCompetitor
            openSlots={openSlots}
            onClose={() => setAdding(false)}
            onDone={(result) => {
              setWarning(result.warning ?? null);
              if (result.startedId) setAdded({ id: result.startedId, at: Date.now() });
            }}
          />
        </Dialog>
      ) : null}
    </>
  );
}
