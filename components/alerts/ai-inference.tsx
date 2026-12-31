"use client";

import { useState } from "react";

import { BrandContextNote } from "@/components/alerts/decision-context";
import { NextStep, hasOption } from "@/components/alerts/next-step";
import type { Reading } from "@/components/alerts/use-readings";
import { AnalysisProgress } from "@/components/analysis/analysis-progress";
import { useAnalysis } from "@/components/analysis/use-analysis";
import { ChannelDrafts } from "@/components/channels/channel-drafts";
import { useChat } from "@/components/chat-provider";
import { Button, quietLink } from "@/components/ui/button";
import { ChoiceChip, ChoiceGroup } from "@/components/ui/choice-chip";
import { Fold } from "@/components/ui/fold";
import { ErrorText } from "@/components/ui/notice";
import { Points } from "@/components/ui/points";
import { alertTitle } from "@/lib/alert-title";
import type { AnalysisPart } from "@/lib/analysis";
import type { SalesChannel } from "@/lib/merchant-profile";
import { toPoints } from "@/lib/points";
import type { Alert } from "@/lib/types/database";

type Choice = AnalysisPart | "text";

const CHOICES: { choice: Choice; label: string }[] = [
  { choice: "meaning", label: "What it means for me" },
  { choice: "options", label: "What I could do" },
  { choice: "text", label: "Ready-to-use text" },
];

const WRITING: Record<AnalysisPart, string> = { meaning: "Reading it for your store", options: "Working out your options" };

/**
 * Everything AI can write about one change, shut until the owner opens it and unwritten until
 * they pick one (ADR-0015). What was written before, including on alerts from when AI wrote
 * by itself, waits behind the same choices and opens for free.
 */
export function AiInference({
  alert,
  reading,
  initialChannel,
}: {
  alert: Alert;
  reading: Reading;
  /** From a link in an email: opens on that channel. Writing still waits for a click. */
  initialChannel?: SalesChannel;
}) {
  const { openChat } = useChat();
  const [chosen, setChosen] = useState<Choice | null>(initialChannel ? "text" : null);
  const [fresh, setFresh] = useState(false);
  const run = useAnalysis(alert.id, reading.onAnalysed);
  const meaning = toPoints(reading.analysis?.deeper_impact || alert.impact);
  const saved: Record<Choice, boolean> = {
    meaning: meaning.length > 0,
    options: hasOption(alert, reading.analysis),
    text: reading.drafts.about({ alertId: alert.id }).size > 0,
  };
  const running = run.status === "running";

  const choose = (choice: Choice) => {
    setChosen(choice);
    if (choice !== "text" && !saved[choice] && !running) run.start(choice);
  };

  const waiting = running && run.part === chosen;
  const failed = !running && run.error && run.part === chosen ? run.error : null;

  return (
    <div className="rounded-2xl border border-purple/35 px-4 sm:px-5">
      <Fold
        title="AI inference"
        icon="sparkles"
        hue="purple"
        hint={Object.values(saved).some(Boolean) ? "Open what was written" : "Written only when you ask"}
        defaultOpen={Boolean(initialChannel)}
        className="border-t-0"
      >
        <ChoiceGroup label="What should AI write?">
          {CHOICES.map(({ choice, label }) => (
            <ChoiceChip key={choice} tone="purple" on={chosen === choice} disabled={running && run.part !== choice && choice !== "text" && !saved[choice]} onClick={() => choose(choice)}>
              {label}
              {saved[choice] ? <span className="font-normal"> · saved</span> : null}
            </ChoiceChip>
          ))}
          <Button
            variant="soft"
            tone="purple"
            size="sm"
            icon="chat"
            onClick={() =>
              openChat({
                alertId: alert.id,
                anchor: "alert",
                subject: alertTitle(alert),
                suggestions: ["Is this worth acting on this week?", "What should I check before I act?"],
              })
            }
          >
            Ask a question
          </Button>
        </ChoiceGroup>
        <p className="mt-2.5 text-sm text-ink-muted">Pick one and AI writes it. New text uses a little AI credit. Saved text opens for free.</p>

        {chosen ? (
          <div className="mt-4 border-t border-border pt-4">
            {waiting ? (
              <AnalysisProgress run={run} label={run.part ? WRITING[run.part] : undefined} />
            ) : chosen === "text" ? (
              <ChannelDrafts alert={alert} profile={reading.profile} store={reading.drafts} initialChannel={initialChannel} />
            ) : chosen === "options" && saved.options ? (
              <NextStep
                alert={alert}
                analysis={reading.analysis}
                fresh={fresh}
                onAnother={() => {
                  setFresh(true);
                  run.start("options");
                }}
                feedback={reading.feedback}
              />
            ) : chosen === "meaning" && saved.meaning ? (
              <>
                {alert.matched_product ? (
                  <p className="mb-2 text-base text-ink">
                    Likely competes with your <span className="font-semibold">{alert.matched_product}</span>
                  </p>
                ) : null}
                <Points points={meaning} shown={3} />
                <BrandContextNote writtenAt={reading.analysis?.deeper_impact ? reading.analysis.created_at : alert.created_at} profile={reading.profile} className="mt-3" />
                <button type="button" onClick={() => run.start("meaning")} className={`mt-3 text-sm ${quietLink}`}>
                  Write it again
                </button>
              </>
            ) : (
              <Button tone="purple" size="sm" icon="sparkles" onClick={() => run.start(chosen)}>
                {failed ? "Try again" : "Write it"}
              </Button>
            )}
            <ErrorText className="mt-2">{failed}</ErrorText>
          </div>
        ) : null}
      </Fold>
    </div>
  );
}
