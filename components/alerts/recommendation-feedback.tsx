"use client";

import { useState, useTransition } from "react";

import { saveContextAnswer, submitFeedback, submitOptionChoice, submitOptionOutcome } from "@/app/actions/feedback";
import {
  CHOICE_LABEL,
  CONTEXT_QUESTION,
  FEEDBACK_REASONS,
  MAX_ANSWER_LENGTH,
  OPTION_CHOICES,
  OPTION_OUTCOMES,
  optionKey,
  OUTCOME_LABEL,
  REASON_LABEL,
  VERDICT_LABEL,
  type ContextSuggestion,
} from "@/lib/feedback";
import { CARD, PanelHeading } from "@/components/page-header";
import { Button, quietLink } from "@/components/ui/button";
import { ChoiceChip, ChoiceGroup } from "@/components/ui/choice-chip";
import { Input } from "@/components/ui/field";
import { ANSWER_HUE } from "@/components/ui/hue";
import { ErrorText } from "@/components/ui/notice";
import type { FeedbackReason, FeedbackVerdict, OptionFeedback, RecommendationFeedback } from "@/lib/types/database";

type Current = Pick<RecommendationFeedback, "verdict" | "reason"> | undefined;

/** Whether it worked is only asked of somebody who did it. */
const FIRST: FeedbackVerdict[] = ["useful", "not_useful", "acted_on", "no_time"];
const RESULTS: FeedbackVerdict[] = ["drove_results", "no_results"];

/**
 * "Was this recommendation useful?" Four answers, then for "not useful" an
 * optional reason, and for "I acted on it" whether it worked. Both can be changed, and the choice is saved the moment it is
 * made. Saved optimistically and rolled back with a message if it fails.
 *
 * It asks about the recommendation, and says so, so a verdict is not read as a
 * rating of the competitor's move or of the alert itself.
 */
export function RecommendationFeedbackControl({
  alertId,
  current,
  onChange,
  className = "",
}: {
  alertId: number;
  current: Current;
  onChange: (next: Pick<RecommendationFeedback, "verdict" | "reason">) => void;
  className?: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = (verdict: FeedbackVerdict, reason: FeedbackReason | null) => {
    const previous = current;
    setError(null);
    onChange({ verdict, reason });
    startTransition(async () => {
      const result = await submitFeedback(alertId, verdict, reason);
      if (!result.ok) {
        setError(result.error ?? "Couldn't save your feedback.");
        if (previous) onChange(previous);
      }
    });
  };

  const result = current && RESULTS.includes(current.verdict);
  const acted = result || current?.verdict === "acted_on";
  const chips = (verdicts: FeedbackVerdict[]) =>
    verdicts.map((verdict) => (
      <ChoiceChip
        key={verdict}
        tone={ANSWER_HUE[verdict]}
        on={current?.verdict === verdict || (verdict === "acted_on" && Boolean(result))}
        disabled={pending}
        onClick={() => save(verdict, verdict === "not_useful" ? (current?.reason ?? null) : null)}
      >
        {VERDICT_LABEL[verdict]}
      </ChoiceChip>
    ));

  return (
    <div className={className}>
      <p className="text-sm font-medium text-ink-muted">Was this recommendation useful?</p>
      <ChoiceGroup label="Feedback on this recommendation" className="mt-2">
        {chips(FIRST)}
      </ChoiceGroup>

      {acted ? (
        <div className="mt-3">
          <p className="text-sm text-ink-muted">Did it work? You can come back to this later.</p>
          <ChoiceGroup label="Did it work?" className="mt-1.5">
            {chips(RESULTS)}
          </ChoiceGroup>
        </div>
      ) : null}

      {current?.verdict === "not_useful" ? (
        <div className="mt-3">
          <p className="text-sm text-ink-muted">Why? Optional.</p>
          <ChoiceGroup label="Reason" className="mt-1.5">
            {FEEDBACK_REASONS.map((reason) => (
              <ChoiceChip key={reason} on={current.reason === reason} disabled={pending} onClick={() => save("not_useful", current.reason === reason ? null : reason)}>
                {REASON_LABEL[reason]}
              </ChoiceChip>
            ))}
          </ChoiceGroup>
        </div>
      ) : null}

      <ErrorText className="mt-2">{error}</ErrorText>
    </div>
  );
}

/**
 * Optional questions raised by repeated feedback. Each can be answered or put
 * off, and neither is required for anything to work. An answer goes into the
 * operator's own business profile, so it is visible and editable in Store Setup.
 * The instructions the models follow do not change.
 */
export function ContextQuestions({
  suggestions,
  answers,
  onSaved,
}: {
  suggestions: ContextSuggestion[];
  answers: Partial<Record<ContextSuggestion["field"], string | null>>;
  onSaved: (field: ContextSuggestion["field"], value: string) => void;
}) {
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const open = suggestions.filter((s) => !dismissed.has(s.field));
  if (open.length === 0) return null;

  return (
    <section aria-label="Questions to improve recommendations" className={`p-5 sm:p-6 ${CARD}`}>
      <PanelHeading
        small
        icon="pencil"
        hue="orange"
        label="Better advice"
        title="A few optional questions"
        description="You said some suggestions missed something. Your answers are used from now on, and you can edit them in Store setup."
      />
      <div className="mt-3 flex flex-col gap-4">
        {open.map((suggestion) => (
          <QuestionRow
            key={suggestion.field}
            suggestion={suggestion}
            initial={answers[suggestion.field] ?? ""}
            onSaved={(value) => onSaved(suggestion.field, value)}
            onSkip={() => setDismissed((prev) => new Set(prev).add(suggestion.field))}
          />
        ))}
      </div>
    </section>
  );
}

function QuestionRow({
  suggestion,
  initial,
  onSaved,
  onSkip,
}: {
  suggestion: ContextSuggestion;
  initial: string;
  onSaved: (value: string) => void;
  onSkip: () => void;
}) {
  const question = CONTEXT_QUESTION[suggestion.field];
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const save = () => {
    setError(null);
    startTransition(async () => {
      const result = await saveContextAnswer(suggestion.field, value);
      if (result.ok) onSaved(value.trim());
      else setError(result.error ?? "Couldn't save your answer.");
    });
  };

  const id = `ctx-${suggestion.field}`;
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold text-ink">
        {question.prompt}
      </label>
      <p className="text-sm text-ink-faint">
        Asked because {suggestion.count} recommendations were marked “{REASON_LABEL[suggestion.because].toLowerCase()}”.
      </p>
      <div className="mt-1.5 flex flex-wrap items-start gap-2">
        <Input
          id={id}
          value={value}
          maxLength={MAX_ANSWER_LENGTH}
          onChange={(event) => setValue(event.target.value)}
          placeholder={question.placeholder}
          className="flex-1"
        />
        <Button onClick={save} disabled={pending || !value.trim()}>
          Save
        </Button>
        <button type="button" onClick={onSkip} className={`px-2 py-2 text-base ${quietLink}`}>
          Not now
        </button>
      </div>
      <ErrorText className="mt-1.5">{error}</ErrorText>
    </div>
  );
}

export type OptionState = Pick<OptionFeedback, "choice" | "reason" | "outcome">;

/**
 * What the operator did with one suggested option: go with it, skip it, or say it
 * does not fit (with an optional reason). For an option they chose, a later,
 * optional "did it help?".
 *
 * Worded as preference throughout. Choosing an option is not a claim that it
 * worked, and the outcome buttons are the operator's own answer, never inferred.
 */
export function OptionFeedbackControl({
  alertId,
  approach,
  current,
  onChange,
}: {
  alertId: number;
  approach: string;
  current: OptionState | undefined;
  onChange: (next: OptionState | undefined) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  const run = (next: OptionState, save: () => Promise<{ ok: boolean; error?: string }>) => {
    const previous = current;
    setError(null);
    setSaved(false);
    onChange(next);
    startTransition(async () => {
      const result = await save();
      if (result.ok) setSaved(true);
      else {
        setError(result.error ?? "Couldn't save that.");
        onChange(previous);
      }
    });
  };

  const choose = (choice: OptionState["choice"], reason: FeedbackReason | null) =>
    run({ choice, reason, outcome: null }, () => submitOptionChoice(alertId, approach, choice, reason));

  const answer = (outcome: NonNullable<OptionState["outcome"]>) =>
    current && run({ ...current, outcome }, () => submitOptionOutcome(alertId, approach, outcome));

  return (
    <div className="mt-4">
      <ChoiceGroup label="What you did with this option">
        {OPTION_CHOICES.map((choice) => (
          <ChoiceChip
            key={choice}
            tone={ANSWER_HUE[choice]}
            on={current?.choice === choice}
            disabled={pending}
            onClick={() => choose(choice, choice === "rejected" ? (current?.reason ?? null) : null)}
          >
            {CHOICE_LABEL[choice]}
          </ChoiceChip>
        ))}
      </ChoiceGroup>

      {current?.choice === "rejected" ? (
        <div className="mt-2.5">
          <p className="text-sm text-ink-muted">Why doesn&apos;t it fit? Optional.</p>
          <ChoiceGroup label="Reason" className="mt-1.5">
            {FEEDBACK_REASONS.map((reason) => (
              <ChoiceChip key={reason} on={current.reason === reason} disabled={pending} onClick={() => choose("rejected", current.reason === reason ? null : reason)}>
                {REASON_LABEL[reason]}
              </ChoiceChip>
            ))}
          </ChoiceGroup>
        </div>
      ) : null}

      {current?.choice === "chosen" ? (
        <div className="mt-2.5">
          <p className="text-sm text-ink-muted">
            Once you have tried it, did it help? Optional. Choosing an option does not mean it worked.
          </p>
          <ChoiceGroup label="Did it help" className="mt-1.5">
            {OPTION_OUTCOMES.map((outcome) => (
              <ChoiceChip key={outcome} tone={ANSWER_HUE[outcome]} on={current.outcome === outcome} disabled={pending} onClick={() => answer(outcome)}>
                {OUTCOME_LABEL[outcome]}
              </ChoiceChip>
            ))}
          </ChoiceGroup>
        </div>
      ) : null}

      {saved && !error ? (
        <p role="status" className="mt-2 text-sm text-ink-faint">
          Saved
        </p>
      ) : null}
      <ErrorText className="mt-2">{error}</ErrorText>
    </div>
  );
}

type OptionRow = Pick<OptionFeedback, "alert_id" | "approach" | "choice" | "reason" | "outcome">;

/** Option feedback for a screen: the rows, a lookup for one alert, and a setter. */
export function useOptionFeedback(initial: OptionFeedback[]) {
  const [rows, setRows] = useState<Map<string, OptionRow>>(
    () => new Map(initial.map((row) => [optionKey(row.alert_id, row.approach), row])),
  );

  return {
    rows: [...rows.values()],
    lookup: (alertId: number) => (approach: string) => {
      const row = rows.get(optionKey(alertId, approach));
      return row ? { choice: row.choice, reason: row.reason, outcome: row.outcome } : undefined;
    },
    set: (alertId: number) => (approach: string, next: OptionState | undefined) =>
      setRows((prev) => {
        const map = new Map(prev);
        if (next) map.set(optionKey(alertId, approach), { alert_id: alertId, approach, ...next });
        else map.delete(optionKey(alertId, approach));
        return map;
      }),
  };
}
