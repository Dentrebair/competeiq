"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

import { requestReviewBrief } from "@/app/actions/review-briefs";
import { Panel, PanelHeading } from "@/components/page-header";
import { Button, textLink } from "@/components/ui/button";
import { ChoiceChip, ChoiceGroup } from "@/components/ui/choice-chip";
import { CopyBlock } from "@/components/ui/copy-block";
import { Fold } from "@/components/ui/fold";
import { ErrorText } from "@/components/ui/notice";
import { Tag } from "@/components/ui/tag";
import { formatDayKey, utcDayKey } from "@/lib/format";
import type { ReviewBrief, ReviewTheme } from "@/lib/reviews/brief";
import { createClient } from "@/lib/supabase/client";
import { tidyText } from "@/lib/tidy-text";
import type { ReviewBriefRow } from "@/lib/types/database";

const DAY_MS = 86_400_000;
/** The database says the same: until then, asking again returns the one there is. */
const FRESH_MS = 30 * DAY_MS;

export type BriefCompetitor = { id: string; name: string };

const HEADING = {
  icon: "chat",
  hue: "pink",
  label: "Real talk",
  title: "What they promise, and what buyers say",
  description: "Complaints that keep coming up, with words you could use in your next ad.",
} as const;

/** In place of the briefs while a brand has none to spend, so it is clear the part exists. */
export const RealTalkOff = () => (
  <Panel className="p-5 sm:p-6">
    <PanelHeading {...HEADING} />
    <p className="mt-4 text-base text-ink-muted">Not switched on for your account yet. Ask the person who invited you.</p>
  </Panel>
);

/** What each competitor says in its ads, what its buyers complain about, and words to answer with. Once a month at most. */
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
    <div ref={panel} className="scroll-mt-4">
      <Panel className="p-5 sm:p-6">
        <PanelHeading
          {...HEADING}
          aside={
            fresh || working ? null : (
              <Button tone="purple" icon="sparkles" onClick={ask}>{ready ? "Write a new brief" : "Write the brief"}</Button>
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
          {working ? <p className="mt-4 text-base text-ink-muted">Reading what buyers say about {competitor.name}. This takes a few minutes, and the page updates by itself.</p> : null}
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

const many = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`;

/** Where the words came from, leaving out a place nobody was heard. */
const places = (reddit: number, reviews: number) =>
  [reddit ? many(reddit, "person on Reddit", "people on Reddit") : null, reviews ? many(reviews, "unhappy review", "unhappy reviews") : null].filter(Boolean).join(" and ");

const SourceLink = ({ href, children }: { href: string; children: string }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className={`${textLink} whitespace-nowrap text-sm`}>
    {children} ↗
  </a>
);

function Brief({ name, brief, generatedAt }: { name: string; brief: ReviewBrief; generatedAt: string | null }) {
  const span = brief.oldest && brief.newest ? ` from ${formatDayKey(brief.oldest)} to ${formatDayKey(brief.newest)}` : "";
  return (
    <div className="mt-5">
      {brief.themes.map((theme, i) => (
        <Fold key={theme.title} title={tidyText(theme.title)} hint={places(theme.sources.reddit, theme.sources.reviews)} defaultOpen={i === 0}>
          <Theme theme={theme} />
        </Fold>
      ))}
      {brief.hooks.length ? (
        <Fold title="How their own ads open" hint="As written">
          <ul className="list-disc space-y-1 pl-5 text-base text-ink-muted">
            {brief.hooks.map((hook) => (
              <li key={hook}>{hook}</li>
            ))}
          </ul>
        </Fold>
      ) : null}
      <div className="border-t border-border pt-4">
        <p className="max-w-2xl text-sm text-ink-muted">
          Based on {places(brief.reddit_read, brief.reviews_read)}
          {span}
          {generatedAt ? `, read ${formatDayKey(utcDayKey(generatedAt))}` : ""}. Unhappy buyers write more often than happy ones, so this shows what goes wrong, not how often. Only say what is true of your own product, and don&apos;t name {name} in an ad.
        </p>
      </div>
    </div>
  );
}

/** What they promise, what buyers say, and one line to use. The other wording is there when wanted. */
function Theme({ theme }: { theme: ReviewTheme }) {
  const [first, ...rest] = [
    { label: "Say this in your next video", text: theme.script },
    { label: "Picture ad headline", text: theme.headline },
    { label: "Answer for your product page", text: theme.faq },
  ].flatMap(({ label, text }) => (text ? [{ label, text: tidyText(text) }] : []));
  return (
    <div className="grid gap-4 @3xl:grid-cols-2 @3xl:gap-6">
      <div className="space-y-4">
        {theme.promise ? (
          <div>
            <Tag hue="blue">Their ad says</Tag>
            <p className="mt-2 text-base text-ink">
              &ldquo;{theme.promise.line}&rdquo; <SourceLink href={theme.promise.url}>See the ad</SourceLink>
            </p>
          </div>
        ) : null}
        <div>
          <Tag hue="pink">Buyers say</Tag>
          <ul className="mt-2 space-y-2">
            {theme.quotes.map(({ text, source, link }) => (
              <li key={text} className="text-base text-ink">
                &ldquo;{text}&rdquo; {link ? <SourceLink href={link}>Reddit</SourceLink> : <span className="whitespace-nowrap text-sm text-ink-muted">{source === "reddit" ? "Reddit" : "Review"}</span>}
              </li>
            ))}
          </ul>
        </div>
      </div>
      {first ? (
        <div>
          <CopyBlock label={first.label} text={first.text} />
          {rest.length ? (
            <Fold title="More wording" className="mt-2 border-t-0">
              <div className="space-y-3">
                {rest.map((piece) => (
                  <CopyBlock key={piece.label} quiet {...piece} />
                ))}
              </div>
            </Fold>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-ink-muted">No wording here: what the AI wrote made a claim we could not back up.</p>
      )}
    </div>
  );
}
