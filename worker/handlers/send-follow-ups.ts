import { checkInMessage, weeklyMessage } from "@/lib/notify/messages";
import { WEEK_MS, weekStart, weeklyDigest } from "@/lib/weekly-digest";

import { deliver, type SendOutcome } from "../deliver";
import { log, logError } from "../log";
import { askedRecently, channelsOf, getAlertsActedOn, getAlertsBetween, getAlertsToAskAbout, getDestinations, markAsked, type Destination } from "../db/messages";
import { enqueueFromWorker } from "../queue-client";
import { getFreshBriefs, requestDueBriefs } from "../db/reviews";

/**
 * Once an hour: ask how alerts went, send Monday's summary, and start the review briefs that
 * are due. It reads and sends what is already saved, and never starts a check of a store.
 */
export async function sendFollowUps(_jobs: unknown, now = new Date()): Promise<void> {
  await startReviewBriefs();
  for (const to of await getDestinations()) {
    // One brand's trouble must not keep the others waiting.
    try {
      await checkIn(to, now);
      if (to.weekly_on) await weekly(to, now);
    } catch (error) {
      logError("follow_ups_failed", error, { brandId: to.brand_id });
    }
  }
}

async function everywhere(to: Destination, send: (channel: ReturnType<typeof channelsOf>[number]) => Promise<SendOutcome>): Promise<boolean> {
  const outcomes: SendOutcome[] = [];
  for (const channel of channelsOf(to)) outcomes.push(await send(channel));
  return outcomes.includes("sent");
}

/** Asked once for each alert, and only while they still remember it. */
async function checkIn(to: Destination, now: Date): Promise<void> {
  const alerts = await getAlertsToAskAbout(to.brand_id);
  if (alerts.length === 0 || (await askedRecently(to.brand_id))) return;
  const items = [{ dedupeKey: `check-in:${now.toISOString().slice(0, 10)}:${alerts[0].id}` }];
  const sent = await everywhere(to, (channel) => deliver(to, channel, "check_in", items, (context) => checkInMessage(context, alerts)));
  if (sent) await markAsked(to.brand_id, alerts.map((alert) => alert.id));
}

const WEEKLY_FROM_HOUR = 8;

/** Any hour of Monday from 08:00 UTC, so a worker that was down at eight still sends it. */
async function weekly(to: Destination, now: Date): Promise<void> {
  if (now.getUTCDay() !== 1 || now.getUTCHours() < WEEKLY_FROM_HOUR) return;
  const thisWeek = weekStart(now.getTime());
  const start = thisWeek - WEEK_MS;
  const [alerts, acted, briefs] = await Promise.all([
    getAlertsBetween(to.brand_id, new Date(start), new Date(thisWeek)),
    getAlertsActedOn(to.brand_id),
    getFreshBriefs(to.brand_id, new Date(start)),
  ]);
  const digest = weeklyDigest(alerts, start);
  // Nothing to say is not worth an email.
  if (digest.sections.length === 0 && acted.length === 0 && briefs.length === 0) return;
  const items = [{ dedupeKey: `weekly:${new Date(thisWeek).toISOString().slice(0, 10)}` }];
  await everywhere(to, (channel) => deliver(to, channel, "weekly", items, (context) => weeklyMessage(context, { digest, acted, briefs })));
}

async function startReviewBriefs(): Promise<void> {
  try {
    const due = await requestDueBriefs();
    for (const briefId of due) await enqueueFromWorker("build_review_brief", { briefId }, { singletonKey: briefId });
    if (due.length) log("review_briefs_started", { count: due.length });
  } catch (error) {
    logError("review_briefs_not_started", error);
  }
}
