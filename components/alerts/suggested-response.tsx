import { AdvisoryNote, SuggestedAction } from "@/components/alerts/decision-context";
import { RecommendationFeedbackControl } from "@/components/alerts/recommendation-feedback";
import type { Alert, RecommendationFeedback } from "@/lib/types/database";

type Verdict = Pick<RecommendationFeedback, "verdict" | "reason">;

/**
 * One alert's suggestion: what to do, what we cannot know about it, and whether it helped.
 * With no suggestion there is nothing to doubt or to judge, so it says only that.
 */
export function SuggestedResponse({
  alert,
  feedback,
  onFeedback,
  brief = false,
}: {
  alert: Alert;
  feedback: Verdict | undefined;
  onFeedback: (next: Verdict) => void;
  /** One line of caution instead of the full note, where many are listed and the note is given once. */
  brief?: boolean;
}) {
  return (
    <>
      <SuggestedAction alert={alert} />
      {alert.recommended_action ? (
        <>
          {brief ? <p className="mt-1.5 text-sm text-ink-muted">A suggestion. Check your own margin and stock first.</p> : <AdvisoryNote className="mt-2" />}
          <RecommendationFeedbackControl alertId={alert.id} current={feedback} onChange={onFeedback} className="mt-3 border-t border-border pt-3" />
        </>
      ) : null}
    </>
  );
}
