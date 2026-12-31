import { signOut } from "@/app/actions/auth";
import { PageBody, PageHeader, Panel, PanelHeading } from "@/components/page-header";
import { ThemeChoice } from "@/components/theme-choice";
import { Button } from "@/components/ui/button";
import { Fold } from "@/components/ui/fold";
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
 * Who is signed in, how the app looks, and what this brand may use. The figures come from its
 * own row (supabase/36 and 37), so a limit changed for one brand shows here without a deploy.
 */
export default async function AccountPage() {
  const user = await requireUser();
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
    <main>
      <PageHeader place="account" />
      <PageBody>
        <Panel className="divide-y divide-border px-5 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="min-w-0">
              <p className="text-base font-medium text-ink">Signed in as</p>
              <p className="break-words text-base text-ink-muted">{user.email}</p>
            </div>
            <form action={signOut}>
              <Button type="submit" variant="soft">
                Sign out
              </Button>
            </form>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <p className="text-base font-medium text-ink">Appearance</p>
            <ThemeChoice />
          </div>
        </Panel>

        {failed || !brand || !limits.data ? (
          <Notice>{userError("read_limits_failed", failed?.message ?? "no limits", "Your limits couldn't be loaded. Reload the page to try again.")}</Notice>
        ) : (
          <Panel className="p-5 sm:p-6">
            <PanelHeading icon="target" hue="blue" label="Your limits" title="What you have used" description="Daily ones start again at midnight UTC, and monthly ones on the 1st." />
            <dl className="mb-6 mt-5 grid gap-x-10 gap-y-6 @2xl:grid-cols-2">
              <Meter hue="blue" label="Competitors" used={competitors.count ?? 0} limit={brand.maxCompetitors} note="Paused ones count too." />
              <Meter hue="green" label="Checks you start today" used={usageOf(entries.data, "check_started", utcDayStart(now))} limit={limits.data.max_checks_per_day} />
              <Meter hue="purple" label="AI you use today" used={Number(spent.data ?? 0)} limit={brand.maxAiUsdPerDay} money note="Only what you ask for: readings, options, drafts, chat and searches." />
              <Meter hue="pink" label="Ad checks this month" used={usageOf(entries.data, "ad_check")} limit={limits.data.max_ad_checks_per_month} note="Alerts are still sent when these run out." />
              <Meter
                hue="teal"
                label="Review briefs this month"
                used={usageOf(entries.data, "review_brief")}
                limit={limits.data.max_review_briefs_per_month}
                note={`At most one every ${REVIEW_BRIEF.refreshDays} days for each competitor.`}
              />
            </dl>
            <Fold title="How these work" icon="bulb" hue="amber">
              <ul className="max-w-2xl list-disc space-y-1.5 pl-5 text-base text-ink-muted">
                <li>One check reads up to {MAX_PRODUCTS_PER_CHECK} products from a competitor. You choose how many.</li>
                <li>Run now works once every {RUN_NOW_COOLDOWN_HOURS} hours for each competitor.</li>
                <li>Automatic checks stay off until you switch them on, then run at most once every {AUTOMATIC_CHECK_HOURS} hours. They are not counted above.</li>
                <li>Checks and alerts use no AI.</li>
                <li>An ad check looks up whether a competitor is advertising a sale or a sold-out product.</li>
              </ul>
            </Fold>
          </Panel>
        )}
      </PageBody>
    </main>
  );
}
