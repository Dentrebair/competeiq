"use client";

import { useState } from "react";

import { submitFeedback } from "@/app/actions/feedback";
import { ChoiceChip, ChoiceGroup } from "@/components/ui/choice-chip";
import { ErrorText } from "@/components/ui/notice";
import { ANSWER_LABEL, FOLLOW_UP, answerAsFeedback, type FollowUpAnswer, type FollowUpQuestion } from "@/lib/follow-up";

export type FollowUpItem = { alertId: number; ask: FollowUpQuestion; title: string };

/**
 * "Did you use this suggestion?" and "Did it work?", asked in the app about alerts they did
 * something with. The answers stay on screen until the page is reloaded, so one can be changed.
 */
export function FollowUpQuestions({
  items,
  heading,
  onAnswered,
  className = "",
}: {
  items: FollowUpItem[];
  heading: string;
  onAnswered?: (alertId: number, feedback: ReturnType<typeof answerAsFeedback>) => void;
  className?: string;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={heading} className={className}>
      <h2 className="text-base font-semibold text-ink">{heading}</h2>
      <p className="mt-0.5 text-sm text-ink-muted">
        One tap each.{items.some(({ ask }) => ask === "how") ? <> &ldquo;No time yet&rdquo; is never held against a suggestion.</> : null}
      </p>
      <ul className="-mb-3 mt-3 divide-y divide-border">
        {items.map((item) => (
          <Question key={`${item.alertId}-${item.ask}`} item={item} onAnswered={onAnswered} />
        ))}
      </ul>
    </section>
  );
}

function Question({ item, onAnswered }: { item: FollowUpItem; onAnswered?: Parameters<typeof FollowUpQuestions>[0]["onAnswered"] }) {
  const [given, setGiven] = useState<FollowUpAnswer | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { question, answers } = FOLLOW_UP[item.ask];

  const answer = async (choice: FollowUpAnswer) => {
    const before = given;
    const feedback = answerAsFeedback(choice);
    setGiven(choice);
    setError(null);
    setSaving(true);
    const result = await submitFeedback(item.alertId, feedback.verdict, feedback.reason).catch(() => ({ ok: false, error: undefined }));
    setSaving(false);
    if (result.ok) return onAnswered?.(item.alertId, feedback);
    setGiven(before);
    setError(result.error ?? "Couldn't save your answer. Try again.");
  };

  return (
    <li className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
      <div className="min-w-0">
        <p className="text-base font-medium text-ink">{item.title}</p>
        <p className="text-sm text-ink-muted">{given && !saving && !error ? "Saved, thank you." : question}</p>
      </div>
      <ChoiceGroup label={question}>
        {answers.map((choice) => (
          <ChoiceChip key={choice} on={given === choice} disabled={saving} onClick={() => void answer(choice)}>
            {ANSWER_LABEL[choice]}
          </ChoiceChip>
        ))}
      </ChoiceGroup>
      <ErrorText className="w-full">{error}</ErrorText>
    </li>
  );
}
