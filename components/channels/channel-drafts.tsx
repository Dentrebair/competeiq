"use client";

import Link from "next/link";
import { useState, useTransition } from "react";

import { submitDraftFeedback } from "@/app/actions/feedback";
import { noteAction } from "@/app/actions/follow-ups";
import { AnalysisProgress } from "@/components/analysis/analysis-progress";
import { useAgentRun, type DraftStore, type DraftSubject } from "@/components/channels/use-channel-drafts";
import { Button, textLink } from "@/components/ui/button";
import { ChoiceChip, ChoiceGroup } from "@/components/ui/choice-chip";
import { ErrorText } from "@/components/ui/notice";
import { DRAFT_FEEDBACK_LABEL, DRAFT_SOURCE_LABEL, type DraftFeedback, type FallbackNote } from "@/lib/agent/draft";
import type { DecisionProfile } from "@/lib/decision-context";
import { CHANNEL_LABEL, type SalesChannel } from "@/lib/merchant-profile";
import { tidyText } from "@/lib/tidy-text";
import type { Alert, ChannelDraft } from "@/lib/types/database";

/**
 * A ready-to-use draft per channel the owner sells on.
 *
 * Opening a channel for the first time writes its draft, which uses a little AI credit.
 * A saved one opens for free. Nothing is written for a channel nobody opens.
 */

export function ChannelDrafts({
  alert,
  ...rest
}: {
  alert: Alert;
  profile: DecisionProfile | null;
  store: DraftStore;
  initialChannel?: SalesChannel;
  className?: string;
}) {
  // The first look at a store is not a move, so there is nothing to answer.
  if (alert.event === "first_check") return null;
  // What "how did it go?" is later asked about.
  return <DraftTabs subject={{ alertId: alert.id }} onUse={(action, draftId) => void noteAction(alert.id, action, draftId).catch(() => {})} {...rest} />;
}

/** One tab per channel, about whatever `subject` names. */
export function DraftTabs({
  subject,
  profile,
  store,
  initialChannel,
  onUse,
  className = "",
}: {
  subject: DraftSubject;
  profile: Pick<DecisionProfile, "stage" | "active_channels"> | null;
  store: DraftStore;
  /** Shown first, from a link. Writing a draft costs money, so that still waits for a click. */
  initialChannel?: SalesChannel;
  onUse?: (action: "open_channel" | "copy_draft", draftId?: string) => void;
  className?: string;
}) {
  const offered = profile?.stage ? profile.active_channels : [];
  const [open, setOpen] = useState<SalesChannel | null>(initialChannel && offered.includes(initialChannel) ? initialChannel : null);
  const { run, ended, start: ask, stop } = useAgentRun<SalesChannel, ChannelDraft>("/api/channel-draft", store.add);
  const start = (channel: SalesChannel) => ask(channel, { ...subject, channel });

  if (offered.length === 0) {
    return (
      <p className={`text-base text-ink-muted ${className}`}>
        Want ready-to-use text for email, ads or social?{" "}
        <Link href="/store-setup" className={textLink}>
          Add your sales channels in Store setup
        </Link>
        .
      </p>
    );
  }

  const drafts = store.about(subject);
  const draft = open ? drafts.get(open) : undefined;
  const running = run && run.key === open ? run : null;
  const problem = ended && ended.key === open ? ended : null;

  const choose = (channel: SalesChannel) => {
    setOpen(channel);
    onUse?.("open_channel");
    if (!drafts.has(channel) && !run) void start(channel);
  };

  return (
    <section aria-label="Channel drafts" className={className}>
      <p className="eyebrow">Ready-to-use drafts</p>
      <p className="mt-1 text-sm text-ink-muted">Choose a channel and AI writes a draft for it. Each new draft uses a little AI credit.</p>
      <ChoiceGroup label="Channel" className="mt-2.5">
        {offered.map((channel) => (
          <ChoiceChip
            key={channel}
            on={open === channel}
            disabled={Boolean(run) && run?.key !== channel && !drafts.has(channel)}
            onClick={() => choose(channel)}
          >
            {CHANNEL_LABEL[channel]}
            {drafts.has(channel) ? <span className="font-normal text-ink-faint"> · saved</span> : null}
          </ChoiceChip>
        ))}
      </ChoiceGroup>

      {running ? (
        <AnalysisProgress
          run={{ phases: running.steps, writing: false, completing: running.completing, startedAt: running.startedAt, stop }}
          label="Writing your draft"
          className="mt-3"
        />
      ) : null}

      {open && !running && problem ? (
        <div className="mt-3">
          {"note" in problem ? (
            <Fallback note={problem.note} />
          ) : (
            <ErrorText>{problem.error}</ErrorText>
          )}
        </div>
      ) : null}

      {open && !running && draft ? <Draft key={draft.id} draft={draft} onAnswer={store.answer} onCopy={() => onUse?.("copy_draft", draft.id)} /> : null}

      {open && !run && (draft || problem || !drafts.has(open)) ? (
        draft ? (
          <button type="button" onClick={() => void start(open)} className={`mt-3 text-base ${textLink}`}>
            Write another version
          </button>
        ) : (
          <Button variant="outline" onClick={() => void start(open)} className="mt-3">
            {problem ? "Try again" : "Write the draft"}
          </Button>
        )
      ) : null}
    </section>
  );
}

export function Fallback({ note, title = "No draft for this one" }: { note: FallbackNote; title?: string }) {
  return (
    <div role="status" className="rounded-xl border border-border bg-surface-sunken p-4">
      <p className="text-base font-semibold text-ink">{title}</p>
      <p className="mt-1 text-sm text-ink-muted">
        {note.reason === "checks"
          ? "Both attempts broke one of your rules or used something we can't back up, so we're not showing them."
          : "It took longer or cost more than one draft is allowed to, so we stopped it."}
      </p>
      <p className="mt-3 text-base text-ink">{tidyText(note.what)}</p>
      <ul className="mt-1.5 list-disc space-y-1 pl-5 text-base text-ink">
        {note.checks.map((check) => (
          <li key={check}>{check}</li>
        ))}
      </ul>
    </div>
  );
}

function Draft({ draft: row, onAnswer, onCopy }: { draft: ChannelDraft; onAnswer: DraftStore["answer"]; onCopy: () => void }) {
  const { draft } = row;
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);
  const text = tidyText(draft.asset.content);

  const copy = async () => {
    onCopy();
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-border bg-surface p-4">
      <p className="text-base text-ink-muted">{tidyText(draft.diagnosis)}</p>
      <p className="mt-2 text-base font-semibold leading-relaxed text-ink">{tidyText(draft.recommended_move)}</p>
      <ol className="mt-2 list-decimal space-y-1 pl-5 text-base text-ink">
        {draft.execution_steps.map((step) => (
          <li key={step}>{tidyText(step)}</li>
        ))}
      </ol>

      <div className="mt-4 rounded-lg border border-border bg-surface-sunken p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-semibold text-ink">{tidyText(draft.asset.type)}</p>
          <Button variant="outline" size="sm" onClick={() => void copy()}>
            {copied === "yes" ? "Copied" : "Copy"}
          </Button>
        </div>
        <p className="mt-2 whitespace-pre-wrap break-words text-base leading-relaxed text-ink">{text}</p>
        {copied === "no" ? <p className="mt-2 text-sm text-sev-critical">Couldn&apos;t copy. Select the text and copy it yourself.</p> : null}
      </div>

      <p className="mt-3 text-sm text-ink-faint">
        {draft.sources.length ? `Based on: ${draft.sources.map((source) => DRAFT_SOURCE_LABEL[source]).join(", ")}. ` : ""}
        AI rates its own confidence as {draft.confidence}. Fill in anything in [brackets] and read it through before you use it.
      </p>

      <AdviceFeedback
        question="What did you do with it? Later drafts learn from your answer."
        current={row.feedback}
        onAnswer={(feedback) => onAnswer(row.id, feedback)}
        save={(feedback) => submitDraftFeedback(row.id, feedback)}
      />
    </div>
  );
}

/** What the owner did with a draft or a plan. Shown at once, and put back if it cannot be saved. */
export function AdviceFeedback({
  question,
  current,
  onAnswer,
  save,
}: {
  question: string;
  current: DraftFeedback | null;
  onAnswer: (feedback: DraftFeedback | null) => void;
  save: (feedback: DraftFeedback) => Promise<{ ok: boolean; error?: string }>;
}) {
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const answer = (feedback: DraftFeedback) => {
    const before = current;
    setError(null);
    onAnswer(feedback);
    startSaving(async () => {
      const result = await save(feedback);
      if (result.ok) return;
      setError(result.error ?? "Couldn't save your answer.");
      onAnswer(before);
    });
  };

  return (
    <div className="mt-3 border-t border-border pt-3">
      <p className="text-sm font-medium text-ink-muted">{question}</p>
      <ChoiceGroup label="What you did with it" className="mt-2">
        {(Object.keys(DRAFT_FEEDBACK_LABEL) as DraftFeedback[]).map((key) => (
          <ChoiceChip key={key} on={current === key} disabled={saving} onClick={() => answer(key)}>
            {DRAFT_FEEDBACK_LABEL[key]}
          </ChoiceChip>
        ))}
      </ChoiceGroup>
      <ErrorText className="mt-2">{error}</ErrorText>
    </div>
  );
}
