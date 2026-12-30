import { draftSchema, readDraft, type DraftContent, type DraftFeedback, type FallbackNote, type FallbackReason } from "@/lib/agent/draft";
import { checkDraft, type DraftCheck } from "@/lib/agent/guardrails";
import type { AgentTask } from "@/lib/agent/harness";
import { RULES, channelBlock, layOutTurn, untrusted } from "@/lib/agent/prompt";
import type { ToolContext } from "@/lib/agent/tools";
import { CHANNEL_LABEL, type BusinessStage, type SalesChannel } from "@/lib/merchant-profile";

import { checkPlan, planLines, planSchema, readPlan, type LaunchPlan } from "./plan";
import { ownFacts, reportFacts, type BlueprintReport } from "./report";

/** What the agent is asked to write from a Blueprint. The loop that runs it is lib/agent/harness.ts. */

export type BlueprintSubject = {
  report: BlueprintReport;
  /** The <brand_profile> block, the owner's rules included. */
  brand: string;
  check: Pick<DraftCheck, "posture" | "stage" | "products" | "ownHost">;
};

const STAGE: Record<"new" | "live", string> = {
  new: `The owner is not selling yet. Choosing a product type, pack size or price range to begin with is part of the job. Do not imply they have products, stock, reviews or customers today, and do not invent a product name for them.`,
  live: `The owner is live and still small. Start from products they already sell. Improve the offer around them first, with a bundle, a free-shipping threshold or a subscription, before suggesting they stock anything new.`,
};
const stageText = (stage: BusinessStage | null) => STAGE[stage === "early_prelaunch" ? "new" : "live"];

const READING = `How to read the comparison:
- It covers only the stores and products listed. It is not the whole market.
- An open price range means none of these stores had a product there. That can be room, or it can mean nobody buys at that price. When you choose one, say which and why.
- Avoid a crowded range unless you can say what makes the owner's offer different there.
- A best-selling order or a sold-out share hints at demand. Neither is a sales figure.`;

const PLAN_SYSTEM = `You are REAL-LEAD, helping the owner of a small online store plan their first 30 days with one clear offer.

Give four things: the price range to start in, one opening offer, what makes them different, and one channel to test first.
The offer must suit this owner's stated position on discounts. If they prefer bundles, offer a bundle or a starter kit. Do not copy a competitor's offer or their free-shipping amount.

${RULES}

${READING}`;

const DRAFT_SYSTEM = `You are REAL-LEAD, advising the owner of a small online store on one sales channel, from a comparison of the competitors they follow.

Write one short plan and one ready-to-use text that wins them early customers on that channel.

${RULES}

${READING}`;

const measured = ({ brand, report }: BlueprintSubject) =>
  [brand, untrusted("comparison", reportFacts(report)), ownFacts(report)].filter(Boolean);

const checkOf = ({ check, report }: BlueprintSubject) => ({
  ...check,
  event: null,
  competitor: report.rivals.map((rival) => rival.name),
});

const note = (report: BlueprintReport, reason: FallbackReason): FallbackNote => {
  const open = report.rows.filter((row) => row.status === "open" && row.fits).length;
  return {
    reason,
    what: "The comparison on this page was counted from real products, so it still stands.",
    checks: [
      open ? `Look at the ${open === 1 ? "price range" : `${open} price ranges`} marked Open and ask whether customers would buy there.` : "Look at the ranges with few products and ask why.",
      "Compare your planned price with the middle price in your category.",
      "Hold off on ad spending until you have an offer you can explain in one sentence.",
    ],
  };
};

/** What to do differently from the last plan, going by what the owner said about it. */
const AGAIN: Record<DraftFeedback, string> = {
  not_relevant: "They said this plan was not relevant. Take a clearly different approach.",
  no_time: "They have not had time to use this plan. Keep the idea and make the first step smaller.",
  implemented: "They used this plan. Build on it with the next step.",
  drove_results: "They used this plan and it got results. Build on it with the next step.",
};

export const launchPlanTask = (
  subject: BlueprintSubject,
  channels: SalesChannel[],
  last: { plan: LaunchPlan; feedback: DraftFeedback | null } | null = null,
): AgentTask<LaunchPlan> => ({
  system: `${PLAN_SYSTEM}\n\n${stageText(subject.check.stage)}`,
  opening: "Reading the comparison and your Store setup",
  sources: ["blueprint", "store_setup"],
  products: subject.check.products,
  // Everything it needs is in the comparison. A lookup here would only add cost.
  tools: null,
  turn: (state) =>
    layOutTurn(
      {
        measured: measured(subject),
        context: [
          last ? `Their last plan. ${last.feedback ? AGAIN[last.feedback] : "They asked for another version, so do not repeat it."}\n${planLines(last.plan)}` : null,
          `Channels to choose the first test from: ${channels.map((c) => `${c} (${CHANNEL_LABEL[c]})`).join(", ")}`,
        ],
      },
      state,
    ),
  shape: (_sources, products) => planSchema(subject.report, channels, products),
  read: (reply) => readPlan(reply, subject.report, channels),
  check: (plan, seen) => checkPlan(plan, { ...checkOf(subject), ...seen }, subject.report),
  fallback: (reason) => note(subject.report, reason),
});

export const blueprintDraftTask = (
  subject: BlueprintSubject & { plan: LaunchPlan | null; pastDrafts: string },
  channel: SalesChannel,
  tools: Omit<ToolContext, "signal" | "channel">,
): AgentTask<DraftContent> => ({
  system: `${DRAFT_SYSTEM}\n\n${stageText(subject.check.stage)}`,
  opening: "Reading the comparison and your Store setup",
  sources: ["blueprint", "store_setup"],
  products: subject.check.products,
  tools: { ...tools, channel },
  turn: (state) =>
    layOutTurn(
      {
        measured: measured(subject),
        context: [
          subject.plan ? `The plan they have been given, to stay in step with:\n${planLines(subject.plan)}` : null,
          subject.pastDrafts || null,
          channelBlock(channel),
        ],
      },
      state,
    ),
  shape: draftSchema,
  read: readDraft,
  check: (draft, seen) => checkDraft(draft, { ...checkOf(subject), ...seen }),
  fallback: (reason) => note(subject.report, reason),
});
