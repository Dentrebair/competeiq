"use client";

import { noteAction } from "@/app/actions/follow-ups";
import { BrandContextNote, ScoreExplainer } from "@/components/alerts/decision-context";
import { SuggestedResponse } from "@/components/alerts/suggested-response";
import { type OptionState } from "@/components/alerts/recommendation-feedback";
import { AnalysisProgress } from "@/components/analysis/analysis-progress";
import { useAnalysis } from "@/components/analysis/use-analysis";
import { ChannelDrafts } from "@/components/channels/channel-drafts";
import type { DraftStore } from "@/components/channels/use-channel-drafts";
import { useChat } from "@/components/chat-provider";
import { DecisionOptions } from "@/components/decision-options";
import { Button, quietLink, textLink } from "@/components/ui/button";
import { EvidenceBody, InsightBlock, WhyItMatters } from "@/components/ui/insight-blocks";
import { ErrorText } from "@/components/ui/notice";
import { PriceSparkline } from "@/components/ui/price-sparkline";
import { alertTitle } from "@/lib/alert-title";
import type { DecisionProfile } from "@/lib/decision-context";
import type { AlertAction } from "@/lib/follow-up";
import type { SalesChannel } from "@/lib/merchant-profile";
import type { PricePosition } from "@/lib/price-insight";
import type { Alert, AlertAnalysis, RecommendationFeedback } from "@/lib/types/database";
import { webAddress } from "@/lib/web-address";

/** An open alert: what it means, the evidence, what to do, and drafts for each channel. */
export function AlertDetail({
  alert,
  analysis,
  profile,
  feedback,
  onFeedback,
  optionFeedback,
  onOptionFeedback,
  position,
  series,
  drafts,
  initialChannel,
  onAnalysed,
  onToggleRead,
}: {
  alert: Alert;
  drafts: DraftStore;
  /** From a link in an email: the channel to show first. Nothing is written until they ask. */
  initialChannel?: SalesChannel;
  profile: DecisionProfile | null;
  feedback: Pick<RecommendationFeedback, "verdict" | "reason"> | undefined;
  onFeedback: (next: Pick<RecommendationFeedback, "verdict" | "reason">) => void;
  optionFeedback: (approach: string) => OptionState | undefined;
  onOptionFeedback: (approach: string, next: OptionState | undefined) => void;
  analysis: AlertAnalysis | null;
  position: PricePosition | null;
  series: number[] | null;
  onAnalysed: (analysis: AlertAnalysis) => void;
  onToggleRead: () => void;
}) {
  const run = useAnalysis(alert.id, onAnalysed);
  const { openChat } = useChat();

  return (
    <div className="border-t border-border bg-surface-sunken px-4 py-5 sm:px-6">
      {/* Meaning left, evidence right, matching the Overview so the answer to
          "where is the proof" is in the same place on both screens. */}
      <div className="grid gap-5 @3xl:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)] @3xl:items-start">
        {/* Same 16px offset as the evidence card's padding, so the two labels
            line up. See the Overview briefing for the same pairing. */}
        <div className="pt-4">
          <WhyItMatters alert={alert} />
          <ScoreExplainer alert={alert} className="mt-3" />
          <BrandContextNote alert={alert} profile={profile} className="mt-3" />
        </div>

        <InsightBlock label="Evidence" className="rounded-xl border border-border bg-surface p-4">
          <EvidenceBody alert={alert} />
          {series ? (
            <div className="mt-3 flex items-center gap-3 border-t border-border pt-3">
              <PriceSparkline values={series} currency={alert.currency} />
              <p className="text-sm text-ink-muted">
                {series.length - 1} price changes on this product
              </p>
            </div>
          ) : null}
          {position ? (
            <p
              className={`mt-3 border-t border-border pt-3 text-sm ${
                position.tone === "below" ? "font-medium text-ink" : "text-ink-muted"
              }`}
            >
              {position.text}
            </p>
          ) : null}
        </InsightBlock>
      </div>

      <InsightBlock label="Suggested response" className="mt-5 rounded-xl border border-border bg-surface p-4">
        <SuggestedResponse alert={alert} feedback={feedback} onFeedback={onFeedback} />
        <ChannelDrafts alert={alert} profile={profile} store={drafts} initialChannel={initialChannel} className="mt-4 border-t border-border pt-4" />
      </InsightBlock>

      {analysis?.alternatives?.length ? (
        <DecisionOptions
          className="mt-3"
          alternatives={analysis.alternatives}
          subject={alert.summary}
          alertId={alert.id}
          optionFeedback={optionFeedback}
          onOptionFeedback={onOptionFeedback}
        />
      ) : (
        run.status === "running" ? (
          <AnalysisProgress run={run} className="mt-3" />
        ) : (
          <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-border-strong bg-surface px-4 py-3">
            <p className="text-base text-ink-muted">No suggested decisions yet.</p>
            <Button onClick={run.start} className="ml-auto">
              {run.error ? "Try again" : "Generate options"}
            </Button>
            <ErrorText className="w-full">{run.error}</ErrorText>
          </div>
        )
      )}

      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
        <Button
          variant="outline"
          onClick={() =>
            openChat({
              alertId: alert.id,
              anchor: "alert",
              subject: alertTitle(alert),
              suggestions: ["Is this worth acting on this week?", "What should I check before I act?"],
            })
          }
        >
          Chat with AI about this
        </Button>
        <button type="button" onClick={onToggleRead} className={`text-base ${quietLink}`}>
          {alert.is_read ? "Mark unread" : "Mark read"}
        </button>
        <RivalLink alertId={alert.id} href={alert.product_url} action="rival_link">
          Open their product
        </RivalLink>
        <RivalLink alertId={alert.id} href={alert.facts?.ads?.url} action="ad_link">
          Open their ad
        </RivalLink>
      </div>
    </div>
  );
}

/** A competitor's own page. Following it counts as doing something with the alert. */
function RivalLink({ alertId, href, action, children }: { alertId: number; href: string | null | undefined; action: AlertAction; children: string }) {
  const address = webAddress(href);
  if (!address) return null;
  const note = () => void noteAction(alertId, action).catch(() => {});
  return (
    <a href={address} target="_blank" rel="noopener noreferrer" onClick={note} onAuxClick={note} className={`text-base ${textLink}`}>
      {children}
    </a>
  );
}
