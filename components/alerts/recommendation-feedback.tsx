"use client";

import { useState, useTransition } from "react";

import { saveContextAnswer, submitFeedback, submitOptionChoice, submitOptionOutcome } from "@/app/actions/feedback";
import {
  CHOICE_LABEL,
  CONTEXT_QUESTION,
  FEEDBACK_REASONS,
  FEEDBACK_VERDICTS,
  MAX_ANSWER_LENGTH,
  OPTION_CHOICES,
  OPTION_OUTCOMES,
  optionKey,
  OUTCOME_LABEL,
  REASON_LABEL,
  VERDICT_LABEL,
  type ContextSuggestion,
} from "@/lib/feedback";
import type { FeedbackReason, FeedbackVerdict, OptionFeedback, RecommendationFeedback } from "@/lib/types/database";

type Current = Pick<RecommendationFeedback, "verdict" | "reason"> | undefined;

const chip =
  "rounded-full border px-3 py-1 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent";

/**
 * "Was this recommendation useful?" Three verdicts, and for "not useful" an
 * optional reason. Both can be changed, and the choice is saved the moment it is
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

  return (
    <div className={className}>
      <p className="text-sm font-medium text-ink-muted">Was this recommendation useful?</p>
      <div className="mt-2 flex flex-wrap gap-2" role="group" aria-label="Feedback on this recommendation">
        {FEEDBACK_VERDICTS.map((verdict) => {
          const selected = current?.verdict === verdict;
          return (
            <button
              key={verdict}
              type="button"
              aria-pressed={selected}
              disabled={pending}
              onClick={() => save(verdict, verdict === "not_useful" ? (current?.reason ?? null) : null)}
              className={`${chip} ${
                selected ? "border-accent bg-accent-wash text-accent" : "border-border text-ink-muted hover:border-border-strong hover:text-ink"
              }`}
            >
              {VERDICT_LABEL[verdict]}
            </button>
          );
        })}
      </div>

      {current?.verdict === "not_useful" ? (
        <div className="mt-3">
          <p className="text-sm text-ink-faint">Why? Optional.</p>
          <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Reason">
            {FEEDBACK_REASONS.map((reason) => {
              const selected = current.reason === reason;
              return (
                <button
                  key={reason}
                  type="button"
                  aria-pressed={selected}
                  disabled={pending}
                  onClick={() => save("not_useful", selected ? null : reason)}
                  className={`${chip} ${
                    selected ? "border-accent bg-accent-wash text-accent" : "border-border text-ink-muted hover:border-border-strong hover:text-ink"
                  }`}
                >
                  {REASON_LABEL[reason]}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="mt-2 text-sm text-sev-critical">
          {error}
        </p>
      ) : null}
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
    <section aria-label="Questions to improve recommendations" className="border-b border-border bg-surface-sunken px-5 py-4">
      <p className="text-base font-semibold text-ink">A few optional questions</p>
      <p className="mt-0.5 text-sm text-ink-muted">
        You marked several recommendations as missing something. Your answers are saved to Store Setup, where you can edit them, and
        are used as context in future readings. They do not change how REAL-LEAD is instructed.
      </p>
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
        <input
          id={id}
          value={value}
          maxLength={MAX_ANSWER_LENGTH}
          onChange={(event) => setValue(event.target.value)}
          placeholder={question.placeholder}
          className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-2 text-base text-ink focus:border-accent focus:outline-none"
        />
        <button
          type="button"
          onClick={save}
          disabled={pending || !value.trim()}
          className="rounded-lg bg-solid px-4 py-2 text-base font-medium text-solid-ink transition-colors hover:bg-solid-hover disabled:opacity-50"
        >
          Save
        </button>
        <button type="button" onClick={onSkip} className="px-2 py-2 text-base text-ink-muted underline-offset-4 hover:text-ink hover:underline">
          Not now
        </button>
      </div>
      {error ? (
        <p role="alert" className="mt-1.5 text-sm text-sev-critical">
          {error}
        </p>
      ) : null}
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

  const pill = (selected: boolean) =>
    `${chip} ${selected ? "border-accent bg-accent-wash text-accent" : "border-border text-ink-muted hover:border-border-strong hover:text-ink"}`;

  return (
    <div className="mt-3 border-t border-border pt-3">
      <div className="flex flex-wrap gap-2" role="group" aria-label="What you did with this option">
        {OPTION_CHOICES.map((choice) => (
          <button
            key={choice}
            type="button"
            aria-pressed={current?.choice === choice}
            disabled={pending}
            onClick={() => choose(choice, choice === "rejected" ? (current?.reason ?? null) : null)}
            className={pill(current?.choice === choice)}
          >
            {CHOICE_LABEL[choice]}
          </button>
        ))}
      </div>

      {current?.choice === "rejected" ? (
        <div className="mt-2.5">
          <p className="text-sm text-ink-faint">Why doesn&apos;t it fit? Optional.</p>
          <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Reason">
            {FEEDBACK_REASONS.map((reason) => (
              <button
                key={reason}
                type="button"
                aria-pressed={current.reason === reason}
                disabled={pending}
                onClick={() => choose("rejected", current.reason === reason ? null : reason)}
                className={pill(current.reason === reason)}
              >
                {REASON_LABEL[reason]}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {current?.choice === "chosen" ? (
        <div className="mt-2.5">
          <p className="text-sm text-ink-faint">
            Once you have tried it, did it help? Optional. Choosing an option does not mean it worked.
          </p>
          <div className="mt-1.5 flex flex-wrap gap-2" role="group" aria-label="Did it help">
            {OPTION_OUTCOMES.map((outcome) => (
              <button key={outcome} type="button" aria-pressed={current.outcome === outcome} disabled={pending} onClick={() => answer(outcome)} className={pill(current.outcome === outcome)}>
                {OUTCOME_LABEL[outcome]}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {saved && !error ? (
        <p role="status" className="mt-2 text-sm text-ink-faint">
          Saved
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-sev-critical">
          {error}
        </p>
      ) : null}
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
