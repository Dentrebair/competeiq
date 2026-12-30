import { PageBody, PageHeader, Panel, PanelHeading } from "@/components/page-header";
import { Meter } from "@/components/ui/meter";
import { Notice } from "@/components/ui/notice";
import { getBrand, requireUser } from "@/lib/dal";
import { AUTOMATIC_CHECK_HOURS, REVIEW_BRIEF, RUN_NOW_COOLDOWN_HOURS } from "@/lib/quotas";
import { MAX_PRODUCTS_PER_CHECK } from "@/lib/monitoring-scope";
import { createClient } from "@/lib/supabase/server";
import { usageOf, utcDayStart, utcMonthStart } from "@/lib/usage";
import { userError } from "@/lib/user-messages";

/** Newest first, so today is always counted in full. */
const MAX_ENTRIES = 1000;

/**
 * What this brand may use, and how much of it is used. The figures come from its own row
 * (supabase/36 and 37), so a limit changed for one brand shows here without a deploy.
 */
export default async function LimitsPage() {
  await requireUser();
  const supabase = await createClient();
  const now = new Date();
  const [brand, limits, competitors, entries, spent] = await Promise.all([
    getBrand(),
    supabase.from("brands").select("max_checks_per_day, max_ad_checks_per_month, max_review_briefs_per_month").maybeSingle(),
    supabase.from("competitors").select("id", { count: "exact", head: true }),
    supabase
      .from("usage_log")
      .select("kind, created_at")
      .in("kind", ["check_started", "ad_check", "review_brief"])
      .gte("created_at", utcMonthStart(now))
      .order("created_at", { ascending: false })
      .limit(MAX_ENTRIES),
    supabase.rpc("ai_spent_today"),
  ]);
  const failed = limits.error ?? competitors.error ?? entries.error ?? spent.error;

  return (
    <main className="pb-12">
      <PageHeader title="Your limits" subtitle="What your account can use, and how much of it is left" />
      <PageBody>
        {failed || !brand || !limits.data ? (
          <Notice>{userError("read_limits_failed", failed?.message ?? "no limits", "Your limits couldn't be loaded. Reload the page to try again.")}</Notice>
        ) : (
          <>
            <Panel className="p-5 sm:p-6">
              <PanelHeading title="Used so far" description="Daily limits start again at midnight UTC, and monthly ones on the 1st." />
              <dl className="mt-5 grid gap-x-10 gap-y-6 @2xl:grid-cols-2">
                <Meter label="Competitors" used={competitors.count ?? 0} limit={brand.maxCompetitors} note="Paused ones count too." />
                <Meter
                  label="Checks you start today"
                  used={usageOf(entries.data, "check_started", utcDayStart(now))}
                  limit={limits.data.max_checks_per_day}
                  note="Automatic checks are not counted here."
                />
                <Meter
                  label="AI you use today"
                  used={Number(spent.data ?? 0)}
                  limit={brand.maxAiUsdPerDay}
                  money
                  note="Drafts, options, chat and competitor searches. Reading your alerts does not count."
                />
                <Meter
                  label="Ad checks this month"
                  used={usageOf(entries.data, "ad_check")}
                  limit={limits.data.max_ad_checks_per_month}
                  note="Whether a competitor is advertising a sale or a sold-out product. Alerts are still sent without one."
                />
                <Meter
                  label="Review briefs this month"
                  used={usageOf(entries.data, "review_brief")}
                  limit={limits.data.max_review_briefs_per_month}
                  note={`What a competitor's unhappy customers say, at most once every ${REVIEW_BRIEF.refreshDays} days for each.`}
                />
              </dl>
            </Panel>
            <Panel className="p-5 sm:p-6">
              <PanelHeading title="The same for everyone" />
              <ul className="mt-3 list-disc space-y-1.5 pl-5 text-base text-ink-muted">
                <li>Up to {MAX_PRODUCTS_PER_CHECK} products per competitor in one check. You choose how many.</li>
                <li>Run now works once every {RUN_NOW_COOLDOWN_HOURS} hours for each competitor.</li>
                <li>Automatic checks are off until you switch them on for a competitor, and then run at most once every {AUTOMATIC_CHECK_HOURS} hours.</li>
              </ul>
            </Panel>
          </>
        )}
      </PageBody>
    </main>
  );
}
