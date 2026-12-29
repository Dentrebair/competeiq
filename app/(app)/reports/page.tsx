import { ReportsView } from "@/components/reports/reports-view";
import { WeeklyDigestPanel } from "@/components/reports/weekly-digest";
import { PageHeader } from "@/components/page-header";
import { requireUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import type { Alert, Digest } from "@/lib/types/database";
import { WEEK_MS, weekStart } from "@/lib/weekly-digest";

export default async function ReportsPage() {
  await requireUser();
  const supabase = await createClient();

  // Rendered once per request, so this is one reading of the clock, not an unstable one.
  // eslint-disable-next-line react-hooks/purity
  const now = Date.now();

  // Newest first, and `generated_at` can be null on a run that never finished —
  // so order by created_at, which every row has.
  const [{ data, error }, weekly] = await Promise.all([
    supabase.from("digests").select("*").order("created_at", { ascending: false }).limit(50),
    supabase
      .from("alerts")
      .select("*")
      .gte("created_at", new Date(weekStart(now) - WEEK_MS).toISOString())
      .order("created_at", { ascending: false })
      .limit(1000),
  ]);

  return (
    <main className="pb-12">
      <PageHeader
        title="Reports"
        subtitle="Your weekly digest, and briefs written from your alerts"
      />

      <div className="px-8 pb-4">
        {weekly.error ? (
          <p role="alert" className="rounded-xl border border-border bg-sev-critical-wash p-4 text-base text-sev-critical">
            Could not read this week&apos;s alerts: {weekly.error.message}
          </p>
        ) : (
          <WeeklyDigestPanel alerts={(weekly.data ?? []) as Alert[]} now={now} />
        )}
      </div>

      {error ? (
        <div className="px-8">
          <p
            role="alert"
            className="rounded-xl border border-border bg-sev-critical-wash p-4 text-base text-sev-critical"
          >
            Could not read briefs: {error.message}
          </p>
        </div>
      ) : (
        <ReportsView initialDigests={(data ?? []) as Digest[]} />
      )}
    </main>
  );
}
