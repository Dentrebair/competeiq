"use client";

import { useState } from "react";

import type { NextStepFeedback } from "@/components/alerts/next-step";
import { useOptionFeedback } from "@/components/alerts/recommendation-feedback";
import { useDraftStore, type DraftStore } from "@/components/channels/use-channel-drafts";
import type { DecisionProfile } from "@/lib/decision-context";
import { reasonSignals, suggestQuestions, type ContextField } from "@/lib/feedback";
import type { Readings } from "@/lib/readings";
import type { AlertAnalysis, RecommendationFeedback } from "@/lib/types/database";

type Verdict = Pick<RecommendationFeedback, "verdict" | "reason">;

/** What one open change needs besides the change itself. */
export interface Reading {
  analysis: AlertAnalysis | null;
  onAnalysed: (analysis: AlertAnalysis) => void;
  feedback: NextStepFeedback;
  drafts: DraftStore;
  profile: DecisionProfile | null;
}

/** Keeps what is written and answered while a page is open, for every page that opens a change. */
export function useReadings(initial: Readings) {
  const [analyses, setAnalyses] = useState(() => new Map(initial.analyses.map((row) => [row.alert_id, row])));
  const [verdicts, setVerdicts] = useState<Map<number, Verdict>>(() => new Map(initial.feedback.map(({ alert_id, verdict, reason }) => [alert_id, { verdict, reason }])));
  const options = useOptionFeedback(initial.optionFeedback);
  const drafts = useDraftStore(initial.drafts);
  const [profile, setProfile] = useState(initial.profile);

  const say = (alertId: number, next: Verdict) => setVerdicts((prev) => new Map(prev).set(alertId, next));

  return {
    say,
    profile,
    /** Asked when several suggestions missed for the same reason. */
    questions: profile ? suggestQuestions(reasonSignals(verdicts, options.rows), profile) : [],
    answer: (field: ContextField, value: string) => setProfile((prev) => (prev ? { ...prev, [field]: value || null } : prev)),
    of: (alertId: number): Reading => ({
      analysis: analyses.get(alertId) ?? null,
      onAnalysed: (analysis) => setAnalyses((prev) => new Map(prev).set(analysis.alert_id, analysis)),
      feedback: { verdict: verdicts.get(alertId), onVerdict: (next) => say(alertId, next), option: options.lookup(alertId), onOption: options.set(alertId) },
      drafts,
      profile,
    }),
  };
}
