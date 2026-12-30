import { AlertsTable } from "@/components/alerts/alerts-table";
import { CollectionHealth } from "@/components/alerts/collection-health";
import type { FollowUpItem } from "@/components/alerts/follow-up-questions";
import { PageBody, PageHeader } from "@/components/page-header";
import { Notice } from "@/components/ui/notice";
import { alertTitle } from "@/lib/alert-title";
import { requireUser } from "@/lib/dal";
import { DECISION_PROFILE_COLUMNS, type DecisionProfile } from "@/lib/decision-context";
import { FEEDBACK_LIMIT } from "@/lib/feedback";
import { questionsDue } from "@/lib/follow-up";
import { isSalesChannel } from "@/lib/merchant-profile";
import { createClient } from "@/lib/supabase/server";
import type { Alert } from "@/lib/types/database";
import { userError } from "@/lib/user-messages";

/** First page. Realtime prepends anything newer as it arrives. */
const PAGE_SIZE = 100;
/** Far more alerts than anyone uses in the week they are asked about. */
const USED_LIMIT = 200;

const text = (value: string | string[] | undefined) => (typeof value === "string" && value ? value : undefined);

export default async function AlertsPage(props: PageProps<"/alerts">) {
  await requireUser();
  const supabase = await createClient();

  // From a signal chip on Competitors, or a link in an email, which names one alert.
  const search = await props.searchParams;
  const linkedId = /^\d{1,15}$/.test(text(search.alert) ?? "") ? Number(search.alert) : undefined;
  const channel = text(search.channel);

  const [alertsResult, configsResult, competitorsResult, profileResult, feedbackResult, optionsResult, usedResult] = await Promise.all([
    supabase.from("alerts").select("*").order("created_at", { ascending: false }).limit(PAGE_SIZE),
    supabase.from("signal_configs").select("*"),
    supabase.from("competitors").select("*").eq("active", true),
    supabase.from("brand_profile").select(DECISION_PROFILE_COLUMNS).maybeSingle(),
    supabase.from("recommendation_feedback").select("*").limit(FEEDBACK_LIMIT),
    supabase.from("option_feedback").select("*").limit(FEEDBACK_LIMIT),
    supabase.from("alert_follow_ups").select("*").order("first_action_at", { ascending: false }).limit(USED_LIMIT),
  ]);

  // eslint-disable-next-line react-hooks/purity -- a server render, once per request
  const due = questionsDue(usedResult.data ?? [], feedbackResult.data ?? [], Date.now()).filter(({ ask }) => ask === "how");

  // An email can be opened, or a question fall due, after newer alerts pushed that one off the first page.
  const recent = (alertsResult.data ?? []) as Alert[];
  const absent = [...new Set([linkedId, ...due.map(({ alertId }) => alertId)])].filter((id) => id !== undefined && !recent.some((a) => a.id === id)) as number[];
  const { data: older } = absent.length ? await supabase.from("alerts").select("*").in("id", absent) : { data: [] };
  const alerts = [...recent, ...((older ?? []) as Alert[])];
  const ids = alerts.map((alert) => alert.id);

  // Options and drafts that were already written open without spending anything again.
  const [{ data: analyses }, { data: drafts }] = ids.length
    ? await Promise.all([
        supabase.from("alert_analyses").select("*").in("alert_id", ids),
        supabase.from("channel_drafts").select("*").in("alert_id", ids).order("created_at", { ascending: false }),
      ])
    : [{ data: [] }, { data: [] }];

  const questions = due.flatMap(({ alertId, ask }): FollowUpItem[] => {
    const alert = alerts.find((a) => a.id === alertId);
    return alert ? [{ alertId, ask, title: `${alert.competitor_name}: ${alertTitle(alert)}` }] : [];
  });

  return (
    <main className="pb-12">
      <PageHeader title="Alerts" subtitle="What your competitors changed, and one thing to do about each" />

      <PageBody>
        <CollectionHealth configs={configsResult.data ?? []} competitors={competitorsResult.data ?? []} />

        {alertsResult.error ? (
          <Notice>{userError("read_alerts_failed", alertsResult.error.message, "Your alerts couldn't be loaded. Reload the page to try again.")}</Notice>
        ) : (
          <>
            {linkedId && !alerts.some((a) => a.id === linkedId) ? <Notice tone="info">The alert in that link is no longer here. These are your latest ones.</Notice> : null}
            <AlertsTable
              // A second link opened in the same tab has to open its own alert.
              key={`${linkedId}:${channel}`}
              initialAlerts={alerts}
              initialAnalyses={analyses ?? []}
              initialFeedback={feedbackResult.data ?? []}
              initialOptionFeedback={optionsResult.data ?? []}
              initialDrafts={drafts ?? []}
              initialConfigs={configsResult.data ?? []}
              brandProfile={(profileResult.data as DecisionProfile | null) ?? null}
              questions={questions}
              link={{ alertId: linkedId, channel: isSalesChannel(channel) ? channel : undefined, competitor: text(search.competitor), signalType: text(search.signal) }}
            />
          </>
        )}
      </PageBody>
    </main>
  );
}
