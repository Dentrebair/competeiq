"use client";

import { useState, type ReactNode } from "react";

import { submitPlanFeedback } from "@/app/actions/blueprint";
import { AnalysisProgress } from "@/components/analysis/analysis-progress";
import { StatusTag } from "@/components/blueprint/comparison";
import { AdviceFeedback, Fallback } from "@/components/channels/channel-drafts";
import { useAgentRun } from "@/components/channels/use-channel-drafts";
import { useChat } from "@/components/chat-provider";
import { OFFER_LABEL } from "@/lib/blueprint/plan";
import { CHANNEL_LABEL } from "@/lib/merchant-profile";
import { tidyText } from "@/lib/tidy-text";
import type { Blueprint } from "@/lib/types/database";

type PlanState = Pick<Blueprint, "plan" | "plan_feedback">;

/** The 30-day plan. Written only when asked for, because it uses a little AI credit. */
export function LaunchPlanSection({ blueprint, selling }: { blueprint: Blueprint; selling: boolean }) {
  const [{ plan, plan_feedback: feedback }, setPlan] = useState<PlanState>(blueprint);
  const { run, ended, start, stop } = useAgentRun<"plan", PlanState>("/api/launch-plan", setPlan);
  const { openChat } = useChat();

  if (blueprint.report?.rows.length === 0) {
    return <p className="text-base text-ink-muted">There are no prices to compare yet, so a plan would be a guess. Check a competitor with more products, then build the Blueprint again.</p>;
  }

  return (
    <div>
      {run ? (
        <AnalysisProgress
          run={{ phases: run.steps, writing: false, completing: run.completing, startedAt: run.startedAt, stop }}
          label="Writing your plan"
        />
      ) : null}
      {!run && ended ? (
        "note" in ended ? (
          <Fallback note={ended.note} title="No plan this time" />
        ) : (
          <p role="alert" className="text-base text-sev-critical">
            {ended.error}
          </p>
        )
      ) : null}

      {!run && plan ? (
        <>
          <div className={`grid grid-cols-1 gap-3 md:grid-cols-2 ${ended ? "mt-4" : ""}`}>
            <Card title={selling ? "Price range to lead with" : "Price range to start in"}>
              <p className="flex flex-wrap items-center gap-2 text-lg font-semibold text-ink">
                {plan.entry_price.range} <StatusTag status={plan.entry_price.status} />
              </p>
              <p className="text-sm text-ink-muted">{plan.entry_price.category}</p>
              <p className="mt-2 text-base text-ink">{tidyText(plan.entry_price.rationale)}</p>
            </Card>
            <Card title={selling ? "Offer to add" : "Opening offer"}>
              <p className="text-lg font-semibold text-ink">{OFFER_LABEL[plan.opening_offer.type]}</p>
              <p className="mt-1 text-base font-medium text-ink">{tidyText(plan.opening_offer.copy)}</p>
              <p className="mt-2 text-base text-ink-muted">{tidyText(plan.opening_offer.rationale)}</p>
            </Card>
            <Card title="What makes you different">
              <p className="text-base font-medium text-ink">{tidyText(plan.difference.statement)}</p>
              <p className="mt-2 text-base text-ink-muted">{tidyText(plan.difference.gap)}</p>
            </Card>
            <Card title="First channel to test">
              <p className="text-lg font-semibold text-ink">{CHANNEL_LABEL[plan.first_test.channel]}</p>
              <p className="mt-1 text-base text-ink">{tidyText(plan.first_test.hypothesis)}</p>
              <ol className="mt-2 list-decimal space-y-1 pl-5 text-base text-ink">
                {plan.first_test.steps.map((step) => (
                  <li key={step}>{tidyText(step)}</li>
                ))}
              </ol>
            </Card>
          </div>
          <p className="mt-3 text-sm text-ink-faint">
            The price range comes from the price map above. The rest is written by AI, which rates its own confidence as {plan.confidence}. Fill in anything in
            [brackets], and check your costs before you act.
          </p>
          <AdviceFeedback
            question="What did you do with this plan? The next version takes your answer into account."
            current={feedback}
            onAnswer={(next) => setPlan((now) => ({ ...now, plan_feedback: next }))}
            save={(next) => submitPlanFeedback(blueprint.id, next)}
          />
        </>
      ) : null}

      {!run ? (
        <div className={`flex flex-wrap items-center gap-x-5 gap-y-3 ${plan || ended ? "mt-4" : ""}`}>
          <button
            type="button"
            onClick={() => void start("plan", { blueprintId: blueprint.id })}
            className={
              plan
                ? "text-base font-medium text-accent underline-offset-4 hover:underline"
                : "rounded-lg bg-solid px-4 py-2.5 text-base font-medium text-solid-ink transition-colors hover:bg-solid-hover"
            }
          >
            {plan ? "Write another version" : ended ? "Try again" : "Write my 30-day plan"}
          </button>
          <button
            type="button"
            onClick={() =>
              openChat({
                blueprintId: blueprint.id,
                anchor: "blueprint",
                subject: "Your Launch Blueprint",
                suggestions: selling
                  ? ["Which of my products should I lead with?", "Is my price out of line with theirs?", "What offer would suit me without a discount?"]
                  : ["Which price range should I start in?", "What would make a first bundle worth buying?", "What should I find out before I spend on ads?"],
              })
            }
            className="text-base font-medium text-accent underline-offset-4 hover:underline"
          >
            Chat with AI about this
          </button>
          {plan ? null : <p className="text-sm text-ink-muted">Uses a little AI credit.</p>}
        </div>
      ) : null}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-4">
      <h3 className="eyebrow mb-2">{title}</h3>
      {children}
    </section>
  );
}
