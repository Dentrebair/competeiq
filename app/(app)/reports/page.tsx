import type { FollowUpItem } from "@/components/alerts/follow-up-questions";
import { PageBody, PageHeader } from "@/components/page-header";
import { ReportsView } from "@/components/reports/reports-view";
import { ReviewBriefs } from "@/components/reports/review-briefs";
import { WeeklyDigestPanel } from "@/components/reports/weekly-digest";
import { Notice } from "@/components/ui/notice";
import { alertTitle } from "@/lib/alert-title";
import { requireUser } from "@/lib/dal";
import { FEEDBACK_LIMIT } from "@/lib/feedback";
import { questionsDue } from "@/lib/follow-up";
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
  const [digests, weekly, acted, competitors, briefs, allowance] = await Promise.all([
    supabase.from("digests").select("*").order("created_at", { ascending: false }).limit(50),
    supabase
      .from("alerts")
      .select("*")
      .gte("created_at", new Date(weekStart(now) - WEEK_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase.from("recommendation_feedback").select("*").eq("verdict", "acted_on").limit(FEEDBACK_LIMIT),
    supabase.from("competitors").select("id, name").eq("active", true).order("name"),
    supabase.from("review_briefs").select("*").order("requested_at", { ascending: false }).limit(100),
    // Off for a brand until its limit is raised (supabase/37).
    supabase.from("brands").select("max_review_briefs_per_month").maybeSingle(),
  ]);

  // "Did it work?" is only ever asked of somebody who said they acted, about a week later.
  const due = questionsDue([], acted.data ?? [], now);
  const { data: asked } = due.length ? await supabase.from("alerts").select("*").in("id", due.map(({ alertId }) => alertId)) : { data: [] };
  const questions = due.flatMap(({ alertId, ask }): FollowUpItem[] => {
    const alert = ((asked ?? []) as Alert[]).find((a) => a.id === alertId);
    return alert ? [{ alertId, ask, title: `${alert.competitor_name}: ${alertTitle(alert)}` }] : [];
  });

  return (
    <main className="pb-12">
      <PageHeader title="Reports" subtitle="Your weekly digest, and briefs written from your alerts" />
      <PageBody>
        {weekly.error ? (
          <Notice>{userError("read_weekly_failed", weekly.error.message, "This week's alerts couldn't be loaded. Reload the page to try again.")}</Notice>
        ) : (
          <WeeklyDigestPanel alerts={(weekly.data ?? []) as Alert[]} now={now} questions={questions} />
        )}
        {allowance.data?.max_review_briefs_per_month || briefs.data?.length ? (
          <ReviewBriefs
            key={typeof brief === "string" ? brief : ""}
            competitors={competitors.data ?? []}
            briefs={briefs.data ?? []}
            now={now}
            initialCompetitor={typeof brief === "string" ? brief : undefined}
          />
        ) : null}
        {digests.error ? (
          <Notice>{userError("read_briefs_failed", digests.error.message, "Your briefs couldn't be loaded. Reload the page to try again.")}</Notice>
        ) : (
          <ReportsView initialDigests={(digests.data ?? []) as Digest[]} />
        )}
      </PageBody>
    </main>
  );
}
