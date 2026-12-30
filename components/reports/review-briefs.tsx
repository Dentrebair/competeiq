"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { requestReviewBrief } from "@/app/actions/review-briefs";
import { Panel, PanelHeading } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { ChoiceChip, ChoiceGroup } from "@/components/ui/choice-chip";
import { ErrorText } from "@/components/ui/notice";
import { formatDayKey, utcDayKey } from "@/lib/format";
import type { ReviewBrief } from "@/lib/reviews/brief";
import { createClient } from "@/lib/supabase/client";
import { tidyText } from "@/lib/tidy-text";
import type { ReviewBriefRow } from "@/lib/types/database";

const DAY_MS = 86_400_000;
/** The database says the same: until then, asking again returns the one there is. */
const FRESH_MS = 30 * DAY_MS;

export type BriefCompetitor = { id: string; name: string };

/** What each competitor's unhappy customers complain about, and how to answer it in an ad. Once a month at most. */
export function ReviewBriefs({
  competitors,
  briefs,
  now,
  initialCompetitor,
}: {
  competitors: BriefCompetitor[];
  /** Newest first. */
  briefs: ReviewBriefRow[];
  now: number;
  /** From the link in the weekly email. */
  initialCompetitor?: string;
}) {
  const router = useRouter();
  const [chosen, setChosen] = useState(competitors.find((c) => c.id === initialCompetitor)?.id ?? competitors[0]?.id);
  const [problem, setProblem] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const panel = useRef<HTMLDivElement>(null);

  // The worker fills the row in. The page is read again then, so nothing here has to be merged by hand.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel("review-briefs")
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "review_briefs" }, () => {
        setNotice(null);
        router.refresh();
      })
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [router]);

  useEffect(() => {
    if (initialCompetitor) panel.current?.scrollIntoView({ block: "start" });
  }, [initialCompetitor]);

  const competitor = competitors.find((c) => c.id === chosen);
  if (!competitor) return null;
  const theirs = briefs.filter((row) => row.competitor_id === competitor.id);
  const newest = theirs[0];
  const ready = theirs.find((row) => row.status === "ready" && row.brief);
  const working = pending || newest?.status === "generating";
  const fresh = ready && now - Date.parse(ready.requested_at) < FRESH_MS;

  const ask = () =>
    startTransition(async () => {
      setProblem(null);
      const result = await requestReviewBrief(competitor.id);
      if (!result.ok) return setProblem(result.error);
      setNotice(result.notice);
      router.refresh();
    });

  return (
    <div ref={panel} className="scroll-mt-16 lg:scroll-mt-4">
      <Panel className="p-5 sm:p-6">
        <PanelHeading
          eyebrow="Monthly creative sprint"
          title="What their unhappy customers say"
          description="Complaints that come up more than once in a competitor's 1 to 3 star reviews, with an angle you could use. For your next batch of ads, not for today."
          aside={
            fresh || working ? null : (
              <Button onClick={ask}>{ready ? "Read their reviews again" : "Read their reviews"}</Button>
            )
          }
        />
        {competitors.length > 1 ? (
          <ChoiceGroup label="Competitor" className="mt-4">
            {competitors.map((c) => (
              <ChoiceChip
                key={c.id}
                on={c.id === competitor.id}
                onClick={() => {
                  setChosen(c.id);
                  setProblem(null);
                }}
              >
                {c.name}
              </ChoiceChip>
            ))}
          </ChoiceGroup>
        ) : null}
        <div aria-live="polite">
          {working ? <p className="mt-4 text-base text-ink-muted">Reading {competitor.name}&apos;s recent reviews. This takes a few minutes, and the page updates by itself.</p> : null}
          {notice ? <p className="mt-2 text-base text-ink">{notice}</p> : null}
        </div>
        <ErrorText className="mt-4">{problem ?? (!working && newest?.status === "failed" ? newest.error : null)}</ErrorText>
        {ready?.brief ? (
          <Brief name={competitor.name} brief={ready.brief} generatedAt={ready.generated_at} />
        ) : !working ? (
          <p className="mt-4 text-base text-ink-muted">No brief for {competitor.name} yet. Each one uses one of your briefs for the month.</p>
        ) : null}
      </Panel>
    </div>
  );
}

function Brief({ name, brief, generatedAt }: { name: string; brief: ReviewBrief; generatedAt: string | null }) {
  const span = brief.oldest && brief.newest ? ` from ${formatDayKey(brief.oldest)} to ${formatDayKey(brief.newest)}` : "";
  return (
    <div className="mt-5">
      <p className="text-sm text-ink-muted">
        From {brief.reviews_read} unhappy {brief.reviews_read === 1 ? "review" : "reviews"}
        {span}
        {generatedAt ? `, read ${formatDayKey(utcDayKey(generatedAt))}` : ""}. Unhappy customers write more often than happy ones, so this is what goes wrong when it does, not how often.
      </p>
      <ol className="mt-4 grid gap-4 @3xl:grid-cols-3">
        {brief.themes.map((theme) => (
          <li key={theme.title} className="rounded-xl border border-border bg-surface-sunken p-4">
            <h3 className="text-base font-semibold text-ink">{tidyText(theme.title)}</h3>
            <p className="tabular text-sm text-ink-muted">
              {theme.mentions} of {brief.reviews_read} reviews
            </p>
            {theme.quotes.map((quote) => (
              <blockquote key={quote} className="mt-2 border-l-2 border-border-strong pl-3 text-base text-ink-muted">
                &ldquo;{quote}&rdquo;
              </blockquote>
            ))}
            {theme.angle ? (
              <p className="mt-3 text-base text-ink">
                <span className="font-semibold">Your angle: </span>
                {tidyText(theme.angle)}
              </p>
            ) : (
              <p className="mt-3 text-sm text-ink-muted">No angle here: what the AI wrote made a claim we could not back up.</p>
            )}
          </li>
        ))}
      </ol>
      {brief.hooks.length ? (
        <div className="mt-5">
          <h3 className="text-base font-semibold text-ink">How their own ads open</h3>
          <ul className="mt-1.5 list-disc space-y-1 pl-5 text-base text-ink-muted">
            {brief.hooks.map((hook) => (
              <li key={hook}>{hook}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="mt-4 text-sm text-ink-muted">Only use an angle that is true of your own product, and don&apos;t name {name} in an ad.</p>
    </div>
  );
}
