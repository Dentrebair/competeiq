import { PageHeader } from "@/components/page-header";
import { AlertDelivery, type LastSent } from "@/components/store-setup/alert-delivery";
import { StoreSetup } from "@/components/store-setup/store-setup";
import { getBrand, requireUser } from "@/lib/dal";
import { createClient } from "@/lib/supabase/server";
import type { BrandProfile, BrandRule, CompetitorSuggestion } from "@/lib/types/database";

/** Every column but the Slack address, which nobody may read (supabase/37). */
const DELIVERY_COLUMNS = "brand_id, email, email_on, slack_connected, weekly_on, updated_at";

export default async function StoreSetupPage() {
  const user = await requireUser();
  const brand = await getBrand();
  const supabase = await createClient();

  const newest = (channel: "email" | "slack") =>
    supabase.from("deliveries").select("status, error, created_at").eq("channel", channel).order("created_at", { ascending: false }).limit(1).maybeSingle();

  const [{ data: profile }, { data: suggestions }, { count }, { data: rules }, { data: delivery }, { data: email }, { data: slack }] = await Promise.all([
    supabase.from("brand_profile").select("*").limit(1).maybeSingle(),
    // Only open suggestions. Accepted ones became competitors; dismissed ones
    // stay in the table purely so they are never proposed again.
    supabase
      .from("competitor_suggestions")
      .select("*")
      .eq("status", "suggested")
      .order("match_score", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false }),
    supabase.from("competitors").select("id", { count: "exact", head: true }),
    supabase.from("brand_rules").select("*").order("created_at"),
    supabase.from("brand_delivery").select(DELIVERY_COLUMNS).maybeSingle(),
    newest("email"),
    newest("slack"),
  ]);
  const last: LastSent = { email: email ?? undefined, slack: slack ?? undefined };

  return (
    <main className="pb-12">
      <PageHeader title="Store setup" subtitle="Tell us what you sell, so the advice is about your business" />
      <StoreSetup
        profile={(profile as BrandProfile | null) ?? null}
        initialSuggestions={(suggestions ?? []) as CompetitorSuggestion[]}
        initialRules={(rules ?? []) as BrandRule[]}
        openSlots={Math.max(0, (brand?.maxCompetitors ?? 0) - (count ?? 0))}
        delivery={<AlertDelivery email={user.email ?? ""} settings={delivery} last={last} />}
      />
    </main>
  );
}
