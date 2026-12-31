import Link from "next/link";

import { LiveRefresh } from "@/components/live-refresh";
import { AtAGlance } from "@/components/overview/at-a-glance";
import { Changes } from "@/components/overview/changes";
import { FindMore } from "@/components/overview/find-more";
import { Guide } from "@/components/overview/guide";
import { QuickCheck } from "@/components/overview/quick-check";
import { PageBody, PageHeader } from "@/components/page-header";
import { buttonClass } from "@/components/ui/button";
import { LinkRow } from "@/components/ui/link-row";
import { Notice } from "@/components/ui/notice";
import { getBrand, requireUser } from "@/lib/dal";
import { isEarlyStage, type BusinessStage } from "@/lib/merchant-profile";
import { changesByCompetitor, tabOf } from "@/lib/overview";
import { readReadings } from "@/lib/readings";
import { createClient } from "@/lib/supabase/server";
import type { Alert, Competitor, CompetitorSuggestion } from "@/lib/types/database";
import { userError } from "@/lib/user-messages";

/** How far back "what changed" looks. */
const WINDOW_DAYS = 120;
/** After this long without a check, "all caught up" would only mean nobody has looked. */
const STALE_DAYS = 7;

export default async function OverviewPage() {
  // The authorization boundary. The layout calls this too; both are deliberate,
  // because a page can render without its layout on some navigations.
  await requireUser();
  const brand = await getBrand();
  const supabase = await createClient();

  // eslint-disable-next-line react-hooks/purity -- a server render, once per request
  const now = Date.now();
  const since = new Date(now - WINDOW_DAYS * 86_400_000).toISOString();

  const [alertsResult, competitorsResult, profileResult, suggestionsResult, checkResult, readings] = await Promise.all([
    supabase.from("alerts").select("*").gte("created_at", since).order("created_at", { ascending: false }).limit(2000),
    // Paused ones too: they are still on the list, and they count towards the limit.
    supabase.from("competitors").select("id, name, active").order("name"),
    supabase.from("brand_profile").select("name, url, stage").limit(1).maybeSingle(),
    supabase
      .from("competitor_suggestions")
      .select("*")
      .eq("status", "suggested")
      .order("match_score", { ascending: false, nullsFirst: false }),
    supabase.from("scrape_runs").select("updated_at").eq("status", "succeeded").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
    readReadings(supabase),
  ]);

  const failed = alertsResult.error ?? competitorsResult.error;
  if (failed) {
    return (
      <main>
        <PageHeader place="overview" headline="Something went wrong" />
        <PageBody>
          <Notice>{userError("read_overview_failed", failed.message, "Your changes couldn't be loaded. Reload the page to try again.")}</Notice>
        </PageBody>
      </main>
    );
  }

  const competitors = (competitorsResult.data ?? []) as Pick<Competitor, "id" | "name" | "active">[];
  const suggestions = (suggestionsResult.data ?? []) as CompetitorSuggestion[];
  const alerts = (alertsResult.data ?? []) as Alert[];
  const { current, past } = changesByCompetitor(competitors, alerts);
  const limit = brand?.maxCompetitors ?? 0;
  const tabs = alerts.map(tabOf(competitors));
  const waiting = tabs.filter((tab) => tab === "attention").length;
  const smaller = tabs.filter((tab) => tab === "weekly").length;
  const lastCheck = checkResult.data?.updated_at ?? null;
  const stale = !lastCheck || now - new Date(lastCheck).getTime() > STALE_DAYS * 86_400_000;

  const store = profileResult.data as { name: string | null; url: string | null; stage: BusinessStage | null } | null;

  return (
    <main>
      <PageHeader
        place="overview"
        {...summary(competitors.length, waiting, stale)}
        actions={
          competitors.length > 0 ? (
            <>
              <Link href="/alerts" className={buttonClass({ variant: "bright" })}>
                See all alerts
              </Link>
              <Link href="/competitors" className={buttonClass({ variant: "clear" })}>
                Check a store
              </Link>
            </>
          ) : null
        }
      />

      <PageBody>
        <LiveRefresh />
        {competitors.length === 0 ? (
          <QuickCheck
            openSlots={limit}
            savedStoreLabel={store ? (store.name ?? store.url?.replace(/^https?:\/\//, "").replace(/\/$/, "") ?? null) : null}
            initialSuggestions={suggestions}
          />
        ) : null}
        {competitors.length > 0 ? <AtAGlance waiting={waiting} smaller={smaller} following={competitors.length} limit={limit} lastCheck={lastCheck} /> : null}
        {current.length || past.length ? <Changes current={current} past={past} readings={readings} /> : null}
        {store?.stage ? null : <LinkRow href="/store-setup" icon="setup" hue="orange" title="Finish Store setup" note="Advice stays general until we know what you sell." />}
        {isEarlyStage(store?.stage) ? <LinkRow href="/blueprint" icon="blueprint" hue="pink" title="Launch Blueprint" note="How your competitors price and sell, and where you could start." /> : null}
        {competitors.length > 0 ? <FindMore following={competitors.length} limit={limit} suggestions={suggestions.length} /> : null}
        <Guide />
      </PageBody>
    </main>
  );
}

/** The whole page in a heading and a line. */
function summary(following: number, waiting: number, stale: boolean): { headline: string; subtitle: string } {
  if (following === 0) return { headline: "Know when a rival moves", subtitle: "Start by finding a competitor to follow." };
  if (waiting > 0) return { headline: `${waiting} ${waiting === 1 ? "change needs" : "changes need"} your attention`, subtitle: "See what they did, then decide. AI helps when you ask it to." };
  return { headline: "You're all caught up", subtitle: stale ? "It has been a while, so run a check." : "Nothing new from the stores you follow." };
}
