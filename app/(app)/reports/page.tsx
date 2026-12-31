import type { FollowUpItem } from "@/components/alerts/follow-up-questions";
import { PageBody, PageHeader } from "@/components/page-header";
import { ReportsView } from "@/components/reports/reports-view";
import { RealTalkOff, ReviewBriefs } from "@/components/reports/review-briefs";
import { SignalHistory, type HistoryPoint } from "@/components/reports/signal-history";
import { WeeklyDigestPanel } from "@/components/reports/weekly-digest";
import { Notice } from "@/components/ui/notice";
import { alertTitle } from "@/lib/alert-title";
import { requireUser } from "@/lib/dal";
import { FEEDBACK_LIMIT } from "@/lib/feedback";
import { questionsDue } from "@/lib/follow-up";
import { tabOf } from "@/lib/overview";
import { HISTORY_DAYS, signalCoverageByType } from "@/lib/signal-history";
import { createClient } from "@/lib/supabase/server";
import type { Alert, Digest } from "@/lib/types/database";
import { userError } from "@/lib/user-messages";
import { WEEK_MS, weekStart } from "@/lib/weekly-digest";

export default async function ReportsPage(props: PageProps<"/reports">) {
  await requireUser();
  const { brief } = await props.searchParams;
  const supabase = await createClient();

  // Rendered once per request, so this is one reading of the clock, not an unstable one.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();

  // Newest first, and `generated_at` can be null on a run that never finished —
  // so order by created_at, which every row has.
  const [digests, weekly, acted, competitors, briefs, allowance, history, configs, unread, checked] = await Promise.all([
    supabase.from("digests").select("*").order("created_at", { ascending: false }).limit(50),
    supabase
      .from("alerts")
      .select("*")
      .gte("created_at", new Date(weekStart(now) - WEEK_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase.from("recommendation_feedback").select("*").eq("verdict", "acted_on").limit(FEEDBACK_LIMIT),
    supabase.from("competitors").select("id, name, auto_check, active").order("name"),
    supabase.from("review_briefs").select("*").order("requested_at", { ascending: false }).limit(100),
    // Off for a brand until its limit is raised (supabase/37).
    supabase.from("brands").select("max_review_briefs_per_month").maybeSingle(),
    supabase
      .from("alerts")
      .select("signal_type, severity, ai_available, created_at")
      .gte("created_at", new Date(now - HISTORY_DAYS * 86_400_000).toISOString())
      .order("created_at", { ascending: false })
      .limit(2000),
    supabase.from("signal_configs").select("competitor_id, signal_type, frequency_hours, enabled"),
    supabase.from("alerts").select("competitor_id, competitor_name, is_read, severity, ai_available, event, product_title").eq("is_read", false).limit(1000),
    supabase.from("scrape_runs").select("updated_at").eq("status", "succeeded").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
  ]);

  // "Did it work?" is only ever asked of somebody who said they acted, about a week later.
  const due = questionsDue([], acted.data ?? [], now);
  const { data: asked } = due.length ? await supabase.from("alerts").select("*").in("id", due.map(({ alertId }) => alertId)) : { data: [] };
  const questions = due.flatMap(({ alertId, ask }): FollowUpItem[] => {
    const alert = ((asked ?? []) as Alert[]).find((a) => a.id === alertId);
    return alert ? [{ alertId, ask, title: `${alert.competitor_name}: ${alertTitle(alert)}` }] : [];
  });

  const points = (history.data ?? []) as HistoryPoint[];
  const stores = competitors.data ?? [];
  const following = stores.filter(({ active }) => active);
  // What the worker will read (worker/db/briefings.ts), counted by the same rule as the tabs on Alerts.
  const tab = tabOf(stores);
  const toSumUp = (unread.data ?? []).filter((alert) => tab(alert) !== "earlier").length;

  return (
    <main>
      <PageHeader place="reports" />
      <PageBody>
        {weekly.error ? (
          <Notice>{userError("read_weekly_failed", weekly.error.message, "This week's alerts couldn't be loaded. Reload the page to try again.")}</Notice>
        ) : (
          <WeeklyDigestPanel alerts={(weekly.data ?? []) as Alert[]} now={now} lastCheck={checked.data?.updated_at ?? null} questions={questions} />
        )}
        {digests.error ? (
          <Notice>{userError("read_briefs_failed", digests.error.message, "Your briefs couldn't be loaded. Reload the page to try again.")}</Notice>
        ) : (
          <ReportsView initialDigests={(digests.data ?? []) as Digest[]} unread={toSumUp} />
        )}
        {allowance.data?.max_review_briefs_per_month || briefs.data?.length ? (
          <ReviewBriefs
            key={typeof brief === "string" ? brief : ""}
            competitors={following}
            briefs={briefs.data ?? []}
            now={now}
            initialCompetitor={typeof brief === "string" ? brief : undefined}
          />
        ) : (
          <RealTalkOff />
        )}
        {points.length > 0 ? <SignalHistory points={points} coverage={signalCoverageByType(configs.data ?? [], following, points)} /> : null}
      </PageBody>
    </main>
  );
}
