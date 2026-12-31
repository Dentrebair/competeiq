"use client";

import { useState } from "react";

import { OptionFeedbackControl, RecommendationFeedbackControl, type OptionState } from "@/components/alerts/recommendation-feedback";
import { useChat } from "@/components/chat-provider";
import { Button, quietLink, textLink } from "@/components/ui/button";
import { Tag } from "@/components/ui/tag";
import { moveChannelLabel } from "@/lib/alert-events";
import { alertTitle } from "@/lib/alert-title";
import { tidyText } from "@/lib/tidy-text";
import type { Alert, AlertAnalysis, RecommendationFeedback } from "@/lib/types/database";

type Verdict = Pick<RecommendationFeedback, "verdict" | "reason">;

/** What the owner said about each option, and how to save it. */
export interface NextStepFeedback {
  verdict: Verdict | undefined;
  onVerdict: (next: Verdict) => void;
  option: (approach: string) => OptionState | undefined;
  onOption: (approach: string, next: OptionState | undefined) => void;
}

/** The suggestion an older alert arrived with. One whose AI failed says only "review this". */
const suggested = (alert: Alert) => (alert.ai_available && alert.recommended_action ? alert.recommended_action : null);

/** Whether there is anything to show without asking AI for it. */
export const hasOption = (alert: Alert, analysis: AlertAnalysis | null): boolean => Boolean(suggested(alert) || analysis?.alternatives.length);

/**
 * What to do about one change, one option at a time: a list of three is a thing to study
 * rather than a thing to do. Ones already written open again for free.
 */
export function NextStep({
  alert,
  analysis,
  onAnother,
  fresh = false,
  feedback,
}: {
  alert: Alert;
  analysis: AlertAnalysis | null;
  /** Have new ones written. Costs a little. */
  onAnother: () => void;
  /** New ones have just been written, so start on the first of those. */
  fresh?: boolean;
  feedback: NextStepFeedback;
}) {
  const { openChat } = useChat();
  const own = suggested(alert);
  const others = analysis?.alternatives ?? [];
  const total = (own ? 1 : 0) + others.length;
  const [at, setAt] = useState(fresh && own && others.length ? 1 : 0);
  const shown = Math.min(at, Math.max(0, total - 1));
  const option = others[shown - (own ? 1 : 0)];
  const last = shown >= total - 1;
  const channel = moveChannelLabel(alert.move_channel);

  return (
    <section aria-label="What you could do">
      {total > 1 ? (
        <p role="status" className="tabular mb-1.5 text-sm text-ink-muted">
          Option {shown + 1} of {total}
        </p>
      ) : null}
      <div className="max-w-2xl">
        {option ? (
          <>
            <p className="text-base font-semibold text-ink">{tidyText(option.approach)}</p>
            <p className="mt-1 text-base leading-relaxed text-ink">{tidyText(option.action)}</p>
            <p className="mt-1.5 text-sm leading-relaxed text-ink-muted">
              <span className="font-semibold text-ink">Trade-off: </span>
              {tidyText(option.tradeoff) || "not stated for this option"}
            </p>
          </>
        ) : own ? (
          <>
            {channel ? <Tag hue="blue" className="mb-2">{channel}</Tag> : null}
            <p className="text-base font-medium leading-relaxed text-ink">{tidyText(own)}</p>
          </>
        ) : null}
        <p className="mt-1.5 text-sm text-ink-muted">A suggestion. Check your own margin and stock first.</p>
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        {last && others.length ? (
          total > 1 ? <span className="text-sm text-ink-muted">Those are all the options.</span> : null
        ) : (
          <Button tone="purple" size="sm" icon="sparkles" onClick={last ? onAnother : () => setAt(shown + 1)}>
            Show another option
          </Button>
        )}
        {shown > 0 ? (
          <button type="button" onClick={() => setAt(shown - 1)} className={`text-base ${quietLink}`}>
            Go back
          </button>
        ) : null}
        <button
          type="button"
          onClick={() =>
            openChat({
              alertId: alert.id,
              anchor: option ? "alternative" : "alert",
              subject: alertTitle(alert),
              suggestions: option
                ? [`What would "${option.approach}" cost me in practice?`, "What would change your recommendation?"]
                : ["Is this worth acting on this week?", "What should I check before I act?"],
            })
          }
          className={`text-base ${textLink}`}
        >
          Ask about this
        </button>
      </div>

      {option ? (
        <OptionFeedbackControl
          key={option.approach}
          alertId={alert.id}
          approach={option.approach}
          current={feedback.option(option.approach)}
          onChange={(next) => feedback.onOption(option.approach, next)}
        />
      ) : own ? (
        <RecommendationFeedbackControl alertId={alert.id} current={feedback.verdict} onChange={feedback.onVerdict} className="mt-4" />
      ) : null}
    </section>
  );
}
