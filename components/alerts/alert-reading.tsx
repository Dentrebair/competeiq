"use client";

import { noteAction } from "@/app/actions/follow-ups";
import { AiInference } from "@/components/alerts/ai-inference";
import { ChangeBrief } from "@/components/alerts/change-brief";
import { RatingNote } from "@/components/alerts/decision-context";
import { FactTags } from "@/components/alerts/fact-tags";
import { ProfitCheck } from "@/components/alerts/profit-check";
import type { Reading } from "@/components/alerts/use-readings";
import { TimeAgo } from "@/components/time-ago";
import { Button, buttonClass } from "@/components/ui/button";
import { SeverityChip, SignalTile } from "@/components/ui/chips";
import { Fold } from "@/components/ui/fold";
import { Icon } from "@/components/ui/icon";
import { EvidenceBody } from "@/components/ui/insight-blocks";
import { PriceSparkline } from "@/components/ui/price-sparkline";
import { isFirstCheck } from "@/lib/alert-events";
import { alertTitle } from "@/lib/alert-title";
import type { AlertAction } from "@/lib/follow-up";
import type { SalesChannel } from "@/lib/merchant-profile";
import { pricePosition, priceSeries } from "@/lib/price-insight";
import type { Alert } from "@/lib/types/database";
import { webAddress } from "@/lib/web-address";

/**
 * One change, read from top to bottom: what happened, what it could cost, and the proof. All of
 * it was measured or worked out by code. What it means and what to do are written by AI, only
 * when the owner opens "AI inference" and picks one. Every page that opens a change uses this.
 */
export function AlertReading({
  alert,
  reading,
  history,
  initialChannel,
  onToggleRead,
}: {
  alert: Alert;
  reading: Reading;
  /** The other changes on the page, for how this product's price has moved. */
  history: Alert[];
  /** From a link in an email: the channel to show first. Nothing is written until they ask. */
  initialChannel?: SalesChannel;
  onToggleRead: () => void;
}) {
  // The first look at a store is a record of it, not a move, so there is nothing to answer.
  const isMove = !isFirstCheck(alert);
  const series = priceSeries(history, alert);
  const position = pricePosition(alert, reading.profile);

  return (
    <article className="flex max-w-2xl flex-col gap-6">
      <header>
        <div className="flex items-start gap-3">
          <SignalTile type={alert.signal_type} className="mt-1 size-9 rounded-lg" />
          <div className="min-w-0">
            <p className="text-base text-ink-muted">
              {alert.competitor_name} · <TimeAgo iso={alert.created_at} />
            </p>
            <h2 className="text-2xl font-bold leading-tight text-ink">{alertTitle(alert)}</h2>
          </div>
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-2">
          <SeverityChip severity={alert.severity} aiAvailable={alert.ai_available} />
          <FactTags alert={alert} />
        </p>
      </header>

      <ChangeBrief alert={alert} />
      <ProfitCheck alert={alert} profile={reading.profile} />

      {isMove ? <AiInference alert={alert} reading={reading} initialChannel={initialChannel} /> : null}

      <div className="border-b border-border">
        <Fold title="Evidence and rating" icon="shield" hue="teal" hint="Why this rating">
          <EvidenceBody alert={alert} facts={false} />
          {series ? (
            <div className="mt-4 flex items-center gap-3">
              <PriceSparkline values={series} currency={alert.currency} />
              <p className="text-sm text-ink-muted">{series.length - 1} price changes on this product</p>
            </div>
          ) : null}
          {position ? <p className="mt-4 text-base text-ink">{position.text}</p> : null}
          {isMove ? (
            <div className="mt-4">
              <RatingNote alert={alert} />
            </div>
          ) : null}
        </Fold>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="soft" tone={alert.is_read ? undefined : "green"} size="sm" icon={alert.is_read ? undefined : "check"} onClick={onToggleRead}>
          {alert.is_read ? "Mark as unread" : "Mark as read"}
        </Button>
        <RivalLink alertId={alert.id} href={alert.product_url} action="rival_link">
          Open their product
        </RivalLink>
        <RivalLink alertId={alert.id} href={alert.facts?.ads?.url} action="ad_link">
          Open their ad
        </RivalLink>
      </div>
    </article>
  );
}

/** A competitor's own page. Following it counts as doing something with the alert. */
function RivalLink({ alertId, href, action, children }: { alertId: number; href: string | null | undefined; action: AlertAction; children: string }) {
  const address = webAddress(href);
  if (!address) return null;
  const note = () => void noteAction(alertId, action).catch(() => {});
  return (
    <a href={address} target="_blank" rel="noopener noreferrer" onClick={note} onAuxClick={note} className={buttonClass({ variant: "soft", tone: action === "ad_link" ? "pink" : "blue", size: "sm" })}>
      {children}
      <Icon name="arrow" className="size-4" />
    </a>
  );
}
