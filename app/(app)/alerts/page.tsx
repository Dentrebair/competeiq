import { AlertsView } from "@/components/alerts/alerts-view";
import { CollectionHealth } from "@/components/alerts/collection-health";
import type { FollowUpItem } from "@/components/alerts/follow-up-questions";
import { PageBody, PageHeader } from "@/components/page-header";
import { Notice } from "@/components/ui/notice";
import { ALERTS_SHOWN } from "@/lib/alert-events";
import { alertTitle } from "@/lib/alert-title";
import { requireUser } from "@/lib/dal";
import { questionsDue } from "@/lib/follow-up";
import { isSalesChannel } from "@/lib/merchant-profile";
import { readReadings } from "@/lib/readings";
import { createClient } from "@/lib/supabase/server";
import type { Alert } from "@/lib/types/database";
import { userError } from "@/lib/user-messages";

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

  const [alertsResult, configsResult, competitorsResult, usedResult, readings] = await Promise.all([
    supabase.from("alerts").select("*").order("created_at", { ascending: false }).limit(ALERTS_SHOWN),
    supabase.from("signal_configs").select("*"),
    supabase.from("competitors").select("id, name, scope_mode, active"),
    supabase.from("alert_follow_ups").select("*").order("first_action_at", { ascending: false }).limit(USED_LIMIT),
    readReadings(supabase),
  ]);
  const competitors = competitorsResult.data ?? [];
  const recent = (alertsResult.data ?? []) as Alert[];

  // eslint-disable-next-line react-hooks/purity -- a server render, once per request
  const due = questionsDue(usedResult.data ?? [], readings.feedback, Date.now()).filter(({ ask }) => ask === "how");

  // An email can be opened, or a question fall due, after newer alerts pushed that one off the first page.
  const absent = [...new Set([linkedId, ...due.map(({ alertId }) => alertId)])].filter((id) => id !== undefined && !recent.some((a) => a.id === id)) as number[];
  const { data: older } = absent.length ? await supabase.from("alerts").select("*").in("id", absent) : { data: [] };
  const alerts = [...recent, ...((older ?? []) as Alert[])];

  const questions = due.flatMap(({ alertId, ask }): FollowUpItem[] => {
    const alert = alerts.find((a) => a.id === alertId);
    return alert ? [{ alertId, ask, title: `${alert.competitor_name}: ${alertTitle(alert)}` }] : [];
  });

  return (
    <main>
      <PageHeader place="alerts" />
      <PageBody>
        <CollectionHealth configs={configsResult.data ?? []} competitors={competitors.filter(({ active }) => active)} />
        {alertsResult.error ? (
          <Notice>{userError("read_alerts_failed", alertsResult.error.message, "Your alerts couldn't be loaded. Reload the page to try again.")}</Notice>
        ) : (
          <>
            {linkedId && !alerts.some((a) => a.id === linkedId) ? <Notice tone="info">The alert in that link is no longer here. These are your latest ones.</Notice> : null}
            <AlertsView
              // A second link opened in the same tab has to open its own alert.
              key={`${linkedId}:${channel}:${text(search.competitor)}:${text(search.signal)}:${text(search.show)}`}
              initialAlerts={alerts}
              competitors={competitors}
              readings={readings}
              questions={questions}
              link={{ alertId: linkedId, tab: search.show === "smaller" ? "weekly" : undefined, channel: isSalesChannel(channel) ? channel : undefined, competitor: text(search.competitor), signalType: text(search.signal) }}
            />
          </>
        )}
      </PageBody>
    </main>
  );
}
