import { runAgent, type AgentResult } from "@/lib/agent/harness";
import { refuse, spendingStop, streamAttempt } from "@/lib/agent/session";
import type { LaunchPlan } from "@/lib/blueprint/plan";
import { readBlueprint } from "@/lib/blueprint/read";
import { launchPlanTask } from "@/lib/blueprint/tasks";
import { brandProfileContext } from "@/lib/brand-context";
import { readBrandProfile, readBrandRules } from "@/lib/brand-profile";
import { requireUserOrRespond } from "@/lib/dal";
import { isGeminiConfigured } from "@/lib/gemini";
import { CHANNEL_LABEL, isEarlyStage, type SalesChannel } from "@/lib/merchant-profile";
import { normaliseStoreUrl } from "@/lib/store-reader";
import { createClient } from "@/lib/supabase/server";

/**
 * Write the 30-day plan for one Launch Blueprint, streaming what it is doing. Runs only
 * when the owner asks. Writing another replaces the last one, and is told what they
 * thought of it.
 */
export async function POST(request: Request) {
  const unauthorized = await requireUserOrRespond();
  if (unauthorized) return unauthorized;
  if (!isGeminiConfigured()) {
    return refuse("The launch plan is not set up yet. GEMINI_API_KEY is missing. The comparison itself is unaffected.", 503);
  }

  let blueprintId: unknown;
  try {
    ({ blueprintId } = (await request.json()) as { blueprintId?: unknown });
  } catch {
    return refuse("Malformed request body.", 400);
  }
  if (typeof blueprintId !== "string" || !blueprintId) return refuse("Say which Blueprint to plan from.", 400);

  const supabase = await createClient();
  const stop = await spendingStop(supabase);
  if (stop) return refuse(stop.error, stop.status);

  const [blueprint, profile, rules] = await Promise.all([readBlueprint(supabase, blueprintId), readBrandProfile(), readBrandRules()]);
  if (typeof blueprint === "string") return refuse(blueprint, 409);
  if (!profile?.stage) return refuse("Finish Store setup first, so the plan can follow how you sell.", 409);
  if (!isEarlyStage(profile.stage)) return refuse("The launch plan is for stores that are new or under $1M a year.", 409);
  if (blueprint.report.rows.length === 0) {
    return refuse("There are no prices to compare yet, so a plan would be a guess. Check a competitor with more products, then build the Blueprint again.", 409);
  }

  const chosen = profile.active_channels;
  const channels = chosen.length ? chosen : (Object.keys(CHANNEL_LABEL) as SalesChannel[]);
  const task = launchPlanTask(
    {
      report: blueprint.report,
      brand: brandProfileContext(profile, rules) ?? "",
      check: {
        posture: profile.pricing_posture,
        stage: profile.stage,
        products: profile.hero_products.map((product) => product.title),
        ownHost: profile.url ? (normaliseStoreUrl(profile.url)?.hostname.replace(/^www\./, "") ?? null) : null,
      },
    },
    channels,
    blueprint.plan && { plan: blueprint.plan, feedback: blueprint.plan_feedback },
  );

  const save = async (result: AgentResult<LaunchPlan>) => {
    // The attempt first: it was paid for whatever became of it.
    const { error } = await supabase.from("agent_runs").insert({
      trigger_type: "blueprint",
      blueprint_id: blueprint.id,
      purpose: "launch_plan",
      channel: null,
      outcome: result.outcome,
      ...result.trace,
    });
    if (error) throw new Error(`could not record the attempt: ${error.message}`);
    if (result.outcome !== "draft") return null;

    const { data, error: planError } = await supabase
      .from("blueprints")
      .update({ plan: result.draft, plan_at: new Date().toISOString(), plan_feedback: null, plan_feedback_at: null })
      .eq("id", blueprint.id)
      .select("plan, plan_at, plan_feedback")
      .single();
    if (planError) throw new Error(`could not save the plan: ${planError.message}`);
    return data;
  };

  return streamAttempt({ name: "launch_plan", context: { blueprintId }, run: (options) => runAgent(task, options), save });
}
