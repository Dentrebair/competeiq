import Link from "next/link";

import { BlueprintView, type BlueprintCompetitor } from "@/components/blueprint/blueprint-view";
import { PageHeader, Panel } from "@/components/page-header";
import { readBrandProfile } from "@/lib/brand-profile";
import { requireUser } from "@/lib/dal";
import { isEarlyStage } from "@/lib/merchant-profile";
import type { RunSummary } from "@/lib/pipeline/run-summary";
import { createClient } from "@/lib/supabase/server";
import type { Blueprint, ChannelDraft } from "@/lib/types/database";

/** After this a build has died, and the next request clears it (supabase/35). */
const STALLED_MS = 15 * 60_000;

export default async function BlueprintPage() {
  await requireUser();
  const supabase = await createClient();
  const profile = await readBrandProfile();
  const stage = profile?.stage ?? null;

  if (!profile || !stage || !isEarlyStage(stage)) {
    return (
      <main className="pb-12">
        <Header />
        <div className="px-4 sm:px-8">
          <Panel className="p-6">
            <p className="text-base text-ink">
              {stage
                ? "The Launch Blueprint is for stores that are new or under $1M a year. Your alerts and briefings already cover what your competitors change."
                : "Tell us where your business is today, and the Blueprint can be built around it."}{" "}
              <Link href={stage ? "/alerts" : "/store-setup"} className="font-medium text-accent underline-offset-4 hover:underline">
                {stage ? "Go to Alerts" : "Go to Store setup"}
              </Link>
            </p>
          </Panel>
        </div>
      </main>
    );
  }

  const [{ data: newest, error }, { data: ready }, { data: competitors }, { data: runs }] = await Promise.all([
    supabase.from("blueprints").select("*").order("requested_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("blueprints").select("*").eq("status", "ready").order("requested_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("competitors").select("id, name").eq("active", true).order("name"),
    supabase.from("scrape_runs").select("competitor_id, collected").eq("status", "succeeded").order("started_at", { ascending: false }).limit(200),
  ]);
  const { data: drafts } = ready
    ? await supabase.from("channel_drafts").select("*").eq("blueprint_id", ready.id).order("created_at", { ascending: false })
    : { data: [] };

  const last = newest as Blueprint | null;
  // eslint-disable-next-line react-hooks/purity -- a server render, once per request
  const stalled = last?.status === "generating" && Date.now() - new Date(last.requested_at).getTime() > STALLED_MS;
  const readCount = (id: string) => (runs?.find((run) => run.competitor_id === id)?.collected as RunSummary | null | undefined)?.products ?? null;

  return (
    <main className="pb-12">
      <Header />
      {error ? (
        <p role="alert" className="px-4 sm:px-8 text-base text-sev-critical">
          The Blueprint could not be loaded. Reload the page to try again.
        </p>
      ) : (
        <BlueprintView
          stage={stage}
          channels={profile.active_channels}
          competitors={(competitors ?? []).map((c): BlueprintCompetitor => ({ id: c.id, name: c.name, products: readCount(c.id) }))}
          building={last?.status === "generating" && !stalled}
          failure={stalled ? "The last build stopped part way. Try again." : last?.status === "failed" ? last.error : null}
          ready={ready as Blueprint | null}
          drafts={(drafts ?? []) as ChannelDraft[]}
        />
      )}
    </main>
  );
}

const Header = () => <PageHeader title="Launch Blueprint" subtitle="How your competitors price and sell, and where you could start" />;
