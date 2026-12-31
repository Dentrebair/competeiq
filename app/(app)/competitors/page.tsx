import { Monitoring } from "@/components/competitors/monitoring";
import type { CompetitorRow } from "@/components/competitors/shared";
import { PageBody, PageHeader } from "@/components/page-header";
import { isFirstCheck } from "@/lib/alert-events";
import { getBrand, requireUser } from "@/lib/dal";
import { isPipelineLive } from "@/lib/pipeline-mode";
import { timelineAlerts } from "@/lib/timeline";
import { SIGNAL_TYPES } from "@/lib/signals";
import { createClient } from "@/lib/supabase/server";
import type { Alert, Competitor, CompetitorCompat, ScrapeRun, SignalConfig } from "@/lib/types/database";
import { Notice } from "@/components/ui/notice";
import { userError } from "@/lib/user-messages";

/** Alerts read for the change-history graphs. Newest first, so the latest are kept if it is hit. */
const HISTORY_LIMIT = 1000;

/** Stable display order. */
const SIGNAL_ORDER = new Map(SIGNAL_TYPES.map((type, index) => [type, index]));

export default async function CompetitorsPage() {
  await requireUser();
  const brand = await getBrand();
  // Captured once on the server: the graph range needs a reference point, and the clock
  // read during a client render would make it depend on when React rendered.
  // eslint-disable-next-line react-hooks/purity
  const serverNow = Date.now();
  const supabase = await createClient();

  // Four flat reads rather than PostgREST embeds. `Relationships: []` in the
  // generated types means embedded-resource syntax is not typed here, and at
  // this scale joining in JS costs nothing.
  const [competitorsResult, configsResult, alertsResult, scrapeRunsResult, compatResult, pipelineLive] = await Promise.all([
    supabase
      .from("competitors")
      .select("*")
      .order("active", { ascending: false })
      .order("name", { ascending: true }),
    supabase.from("signal_configs").select("*"),
    supabase
      .from("alerts")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(HISTORY_LIMIT),
    // Only the most recent run per competitor matters for "what is Run Now
    // doing" — the client keeps this fresh afterwards over Realtime.
    supabase
      .from("scrape_runs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(200),
    supabase.from("competitor_compat").select("*"),
    isPipelineLive(),
  ]);

  const error = competitorsResult.error ?? configsResult.error;

  const configsByCompetitor = new Map<string, SignalConfig[]>();
  for (const config of (configsResult.data ?? []) as SignalConfig[]) {
    const list = configsByCompetitor.get(config.competitor_id) ?? [];
    list.push(config);
    configsByCompetitor.set(config.competitor_id, list);
  }

  // Each competitor's changes, newest first. The first look at a store is not one. Matched on
  // the name, because an alert keeps it when its competitor is deleted and competitor_id is
  // then null.
  const historyByName = new Map<string, Alert[]>();
  for (const alert of (alertsResult.data ?? []) as Alert[]) {
    if (isFirstCheck(alert)) continue;
    const list = historyByName.get(alert.competitor_name) ?? [];
    list.push(alert);
    historyByName.set(alert.competitor_name, list);
  }

  // Newest scrape run per competitor — this is "what Run Now is doing right now".
  const latestRunByCompetitor = new Map<string, ScrapeRun>();
  for (const run of (scrapeRunsResult.data ?? []) as ScrapeRun[]) {
    if (!latestRunByCompetitor.has(run.competitor_id)) {
      latestRunByCompetitor.set(run.competitor_id, run);
    }
  }

  const evidenceByCompetitor = new Map(
    ((compatResult.data ?? []) as CompetitorCompat[]).map((row) => [row.competitor_id, row.evidence]),
  );

  const competitors: CompetitorRow[] = ((competitorsResult.data ?? []) as Competitor[]).map(
    (competitor) => ({
      ...competitor,
      configs: (configsByCompetitor.get(competitor.id) ?? []).sort(
        (a, b) =>
          (SIGNAL_ORDER.get(a.signal_type) ?? 99) - (SIGNAL_ORDER.get(b.signal_type) ?? 99),
      ),
      latest: historyByName.get(competitor.name)?.[0] ?? null,
      history: timelineAlerts(historyByName.get(competitor.name) ?? []),
      latestRun: latestRunByCompetitor.get(competitor.id) ?? null,
      evidence: evidenceByCompetitor.get(competitor.id) ?? null,
    }),
  );

  return (
    <main>
      {error ? (
        <>
          <PageHeader place="competitors" />
          <PageBody>
            <Notice>{userError("read_competitors_failed", error.message, "Your competitors couldn't be loaded. Reload the page to try again.")}</Notice>
          </PageBody>
        </>
      ) : (
        <Monitoring competitors={competitors} maxCompetitors={brand?.maxCompetitors ?? 0} pipelineLive={pipelineLive} now={serverNow} />
      )}
    </main>
  );
}
