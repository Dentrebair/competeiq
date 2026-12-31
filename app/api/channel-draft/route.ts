import type { DraftContent } from "@/lib/agent/draft";
import { alertDraftTask, runAgent, type AgentResult, type AgentTask } from "@/lib/agent/harness";
import { pastDraftLines, pickExamples } from "@/lib/agent/memory";
import { eventOf, objectiveOf } from "@/lib/agent/prompt";
import { answeredDrafts, cacheIn, refuse, spendingStop, streamAttempt, type Supabase } from "@/lib/agent/session";
import { readBlueprint } from "@/lib/blueprint/read";
import { blueprintDraftTask } from "@/lib/blueprint/tasks";
import { brandProfileContext } from "@/lib/brand-context";
import { limitNote, postureFor } from "@/lib/calculator/start";
import { readBrandProfile, readBrandRules } from "@/lib/brand-profile";
import { requireUserOrRespond } from "@/lib/dal";
import { isGeminiConfigured } from "@/lib/gemini";
import { CHANNEL_LABEL, isSalesChannel, type SalesChannel } from "@/lib/merchant-profile";
import { normaliseStoreUrl } from "@/lib/store-reader";
import { createClient } from "@/lib/supabase/server";
import type { Alert, ChannelDraft } from "@/lib/types/database";
import { userError } from "@/lib/user-messages";

/**
 * Write one draft for one of the owner's channels, about one alert or one Launch
 * Blueprint, streaming what it is doing. Runs only when the owner opens a channel, so an
 * unopened one costs nothing.
 *
 * Every attempt is recorded in `agent_runs`, whatever became of it: the daily limit is
 * counted from there. Only a draft that passed the checks is saved to `channel_drafts`.
 */

/** What the draft is about, in the columns both tables use. */
type Subject = { alert_id: number } | { blueprint_id: string };
type Prepared = { task: AgentTask<DraftContent>; subject: Subject; event: string | null };

/** The owner's side of any draft, or why there is none to write for. */
async function ownerFor(supabase: Supabase, channel: SalesChannel) {
  const [profile, rules, past] = await Promise.all([readBrandProfile(), readBrandRules(), answeredDrafts(supabase)]);
  if (!profile?.stage) return "Finish Store setup first, so the draft can follow how you sell.";
  if (!profile.active_channels.includes(channel)) return `${CHANNEL_LABEL[channel]} is not one of your channels in Store setup.`;
  const own = profile.url ? normaliseStoreUrl(profile.url) : null;
  return {
    stage: profile.stage,
    // A rule for another channel would only confuse this one.
    brand: brandProfileContext(profile, rules.filter((rule) => !rule.channel || rule.channel === channel)) ?? "",
    profile,
    pastDrafts: (event: string | null) => pastDraftLines(pickExamples(past, { event, channel })),
    check: {
      posture: profile.pricing_posture,
      stage: profile.stage,
      products: profile.hero_products.map((product) => product.title),
      ownHost: own?.hostname.replace(/^www\./, "") ?? null,
    },
    tools: {
      ownStore: own && profile.platform === "shopify" && profile.hero_products.length ? own.origin : null,
      currency: profile.currency,
      cache: cacheIn(supabase),
      now: new Date(),
    },
  };
}

async function forAlert(supabase: Supabase, alert: Alert, channel: SalesChannel): Promise<Prepared | string> {
  const [owner, competitor] = await Promise.all([
    ownerFor(supabase, channel),
    alert.competitor_id
      ? supabase.from("competitors").select("url").eq("id", alert.competitor_id).maybeSingle().then(({ data }) => data)
      : null,
  ]);
  if (typeof owner === "string") return owner;
  const event = eventOf(alert);
  return {
    subject: { alert_id: alert.id },
    event,
    task: alertDraftTask({
      alert,
      event,
      channel,
      brand: [owner.brand, limitNote(owner.profile, alert)].filter(Boolean).join("\n\n"),
      pastDrafts: owner.pastDrafts(event),
      check: { ...owner.check, posture: postureFor(owner.profile, alert), competitor: alert.competitor_name },
      tools: {
        ...owner.tools,
        competitor: {
          name: alert.competitor_name,
          origin: competitor?.url ? (normaliseStoreUrl(competitor.url)?.origin ?? null) : null,
          productUrl: alert.product_url,
        },
        objective: objectiveOf(event),
      },
    }),
  };
}

async function forBlueprint(supabase: Supabase, blueprintId: string, channel: SalesChannel): Promise<Prepared | string> {
  const [owner, blueprint] = await Promise.all([ownerFor(supabase, channel), readBlueprint(supabase, blueprintId)]);
  if (typeof owner === "string") return owner;
  if (typeof blueprint === "string") return blueprint;
  return {
    subject: { blueprint_id: blueprintId },
    event: null,
    task: blueprintDraftTask(
      { report: blueprint.report, plan: blueprint.plan, brand: owner.brand, check: owner.check, pastDrafts: owner.pastDrafts(null) },
      channel,
      // Competitors' pages were read when the Blueprint was built, so there is none to look up here.
      { ...owner.tools, competitor: { name: "", origin: null, productUrl: null }, objective: "first_channel_acquisition" },
    ),
  };
}

/** Record the attempt, then the draft if there is one. The attempt comes first: it was paid for either way. */
async function save(
  supabase: Supabase,
  { subject, event }: Prepared,
  channel: SalesChannel,
  result: AgentResult,
): Promise<ChannelDraft | null> {
  const { data: run, error } = await supabase
    .from("agent_runs")
    .insert({
      ...subject,
      trigger_type: "alert_id" in subject ? "alert" : "blueprint",
      purpose: "channel_draft",
      channel,
      outcome: result.outcome,
      ...result.trace,
    })
    .select("trace_id")
    .single();
  if (error) throw new Error(`could not record the attempt: ${error.message}`);
  if (result.outcome !== "draft") return null;

  const { data: saved, error: draftError } = await supabase
    .from("channel_drafts")
    .insert({ ...subject, trace_id: run.trace_id, event, channel, draft: result.draft })
    .select()
    .single();
  if (draftError) throw new Error(`could not save the draft: ${draftError.message}`);
  return saved;
}

export async function POST(request: Request) {
  const unauthorized = await requireUserOrRespond();
  if (unauthorized) return unauthorized;
  if (!isGeminiConfigured()) {
    return refuse("Channel drafts are not set up yet. GEMINI_API_KEY is missing. The alerts themselves are unaffected.", 503);
  }

  let body: { alertId?: unknown; blueprintId?: unknown; channel?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return refuse("Malformed request body.", 400);
  }
  const { alertId, blueprintId, channel } = body;
  const about: { alertId: number } | { blueprintId: string } | null =
    typeof alertId === "number" && Number.isInteger(alertId) && alertId > 0 && blueprintId === undefined
      ? { alertId }
      : typeof blueprintId === "string" && blueprintId && alertId === undefined
        ? { blueprintId }
        : null;
  if (!about || !isSalesChannel(channel)) return refuse("Say what to write about and for which channel.", 400);

  const supabase = await createClient();
  let alert: Alert | null = null;
  if ("alertId" in about) {
    const { data, error } = await supabase.from("alerts").select("*").eq("id", about.alertId).maybeSingle();
    if (error) return refuse(userError("channel_draft_alert_unreadable", error.message, "Could not read that alert. Try again.", about), 500);
    if (!data) return refuse("That alert no longer exists.", 404);
    alert = data as Alert;
  }

  // Checked before anything is spent, and refused when it cannot be checked.
  const stop = await spendingStop(supabase);
  if (stop) return refuse(stop.error, stop.status);

  const prepared = "blueprintId" in about ? await forBlueprint(supabase, about.blueprintId, channel) : await forAlert(supabase, alert!, channel);
  if (typeof prepared === "string") return refuse(prepared, 409);

  return streamAttempt({
    name: "channel_draft",
    context: { ...about, channel },
    run: (options) => runAgent(prepared.task, options),
    save: (result) => save(supabase, prepared, channel, result),
  });
}
