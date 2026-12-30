import { IntelligenceView } from "@/components/intelligence/intelligence-view";
import { LiveRefresh } from "@/components/live-refresh";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/dal";
import { FEEDBACK_LIMIT } from "@/lib/feedback";
import { DECISION_PROFILE_COLUMNS, type DecisionProfile } from "@/lib/decision-context";
import { createClient } from "@/lib/supabase/server";
import type { Alert, AlertAnalysis, Competitor, OptionFeedback, RecommendationFeedback } from "@/lib/types/database";
import { Notice } from "@/components/ui/notice";
import { userError } from "@/lib/user-messages";

/**
 * Filtering happens in the browser over one payload rather than a query per
 * change of filter. At one operator and a few hundred alerts that is a fraction
 * of a megabyte, and it makes the timeline respond instantly — which matters
 * because this screen is used by flicking between changes, not by running one
 * careful search.
 */
const PAGE_SIZE = 300;

export default async function IntelligencePage() {
  await requireUser();
  // Captured once, on the server, and handed down. The "last 7 days" filter needs
  // a reference point, and reading it during a client render makes the filtered
  // list depend on when React happened to re-render.
  // eslint-disable-next-line react-hooks/purity
  const serverNow = Date.now();
  const supabase = await createClient();

  const [alertsResult, competitorsResult, profileResult] = await Promise.all([
    supabase
      .from("alerts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(PAGE_SIZE),
    supabase.from("competitors").select("*").order("name"),
    supabase.from("brand_profile").select(DECISION_PROFILE_COLUMNS).maybeSingle(),
  ]);

  const alerts = (alertsResult.data ?? []) as Alert[];

  const { data: analysisRows } = alerts.length
    ? await supabase
        .from("alert_analyses")
        .select("*")
        .in(
          "alert_id",
          alerts.map((alert) => alert.id),
        )
    : { data: [] };

  // Drafts already written open without spending anything again.
  const { data: draftRows } = alerts.length
    ? await supabase
        .from("channel_drafts")
        .select("*")
        .in(
          "alert_id",
          alerts.map((alert) => alert.id),
        )
        .order("created_at", { ascending: false })
    : { data: [] };

  const { data: feedbackRows } = await supabase.from("recommendation_feedback").select("*").limit(FEEDBACK_LIMIT);

  const { data: optionRows } = await supabase.from("option_feedback").select("*").limit(FEEDBACK_LIMIT);

  return (
    <main className="pb-12">
      <PageHeader
        title="Intelligence"
        subtitle="Investigate the evidence behind each competitor move"
        status={<LiveRefresh />}
      />

      {alertsResult.error ? (
        <div className="px-4 sm:px-8">
          <Notice>{userError("read_alerts_failed", alertsResult.error.message, "Your alerts couldn't be loaded. Reload the page to try again.")}</Notice>
        </div>
      ) : alerts.length === 0 ? (
        <div className="px-4 sm:px-8">
          <p className="rounded-xl border border-dashed border-border-strong p-10 text-base text-ink-muted">
            No changes have been collected yet. Once monitoring runs, every detected move and the
            evidence behind it appears here.
          </p>
        </div>
      ) : (
        <IntelligenceView
          alerts={alerts}
          now={serverNow}
          initialFeedback={(feedbackRows ?? []) as RecommendationFeedback[]}
          initialOptionFeedback={(optionRows ?? []) as OptionFeedback[]}
          initialDrafts={draftRows ?? []}
          profile={(profileResult.data as DecisionProfile | null) ?? null}
          initialAnalyses={(analysisRows ?? []) as AlertAnalysis[]}
          competitors={((competitorsResult.data ?? []) as Competitor[]).map((c) => c.name)}
        />
      )}
    </main>
  );
}
