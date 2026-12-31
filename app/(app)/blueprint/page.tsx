import Link from "next/link";

import { BlueprintView, type BlueprintCompetitor } from "@/components/blueprint/blueprint-view";
import { PageBody, PageHeader } from "@/components/page-header";
import { buttonClass } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";
import { Notice } from "@/components/ui/notice";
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
      <main>
        <Header />
        <PageBody>
          <Empty
            icon="blueprint"
            hue="pink"
            title={stage ? "You're past this step" : "Where is your business today?"}
            action={
              <Link href={stage ? "/alerts" : "/store-setup"} className={buttonClass()}>
                {stage ? "Go to Alerts" : "Go to Store setup"}
              </Link>
            }
          >
            {stage
              ? "The Launch Blueprint is for stores that are new or under $1M a year. Your alerts and briefings already cover what your competitors change."
              : "Answer that first, and the Blueprint can be built around it."}
          </Empty>
        </PageBody>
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
    <main>
      <Header />
      {error ? (
        <PageBody>
          <Notice>The Blueprint could not be loaded. Reload the page to try again.</Notice>
        </PageBody>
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

const Header = () => <PageHeader place="blueprint" />;
