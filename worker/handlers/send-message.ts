import type { Job } from "pg-boss";

import { alertSurface } from "@/lib/alert-events";
import { alertMessage, testMessage } from "@/lib/notify/messages";
import type { JobData } from "@/lib/queue/jobs";

import { deliver, type SendOutcome } from "../deliver";
import { getBrandProfile } from "../db/briefings";
import { log, logError } from "../log";
import { channelsOf, getAlerts, getDestination } from "../db/messages";

/**
 * Send new alerts where their owner asked for them, or the test an owner pressed.
 *
 * One message per check, however many things changed. Only what needs attention is sent: the
 * smaller changes wait for Monday. A place that is down fails the job so it is tried again,
 * and the places already reached are skipped then.
 */
export async function sendMessage(jobs: Job<JobData["send_message"]>[]): Promise<void> {
  for (const { data } of jobs) {
    const outcomes = data.kind === "test" ? [await sendTest(data)] : await sendAlerts(data);
    if (outcomes.includes("later")) throw new Error("A message could not be sent yet");
  }
}

async function sendTest({ brandId, channel, requestId }: Extract<JobData["send_message"], { kind: "test" }>): Promise<SendOutcome> {
  const to = await getDestination(brandId);
  if (!to || !channelsOf(to).includes(channel)) return "nothing";
  return deliver(to, channel, "test", [{ dedupeKey: `test:${requestId}` }], testMessage);
}

async function sendAlerts({ brandId, alertIds }: Extract<JobData["send_message"], { kind: "alerts" }>): Promise<SendOutcome[]> {
  const to = await getDestination(brandId);
  if (!to) return [];
  const alerts = (await getAlerts(brandId, alertIds)).filter((alert) => alertSurface(alert) === "attention" && alert.event !== "first_check");
  if (alerts.length === 0) {
    log("alerts_below_sending", { brandId, count: alertIds.length });
    return [];
  }
  // Only fills in the calculator. A message is worth sending without it.
  const profile = await getBrandProfile(brandId).catch((error: unknown) => {
    logError("brand_profile_unreadable", error, { brandId });
    return null;
  });
  const outcomes: SendOutcome[] = [];
  for (const channel of channelsOf(to)) {
    outcomes.push(
      await deliver(
        to,
        channel,
        "alert",
        alerts.map((alert) => ({ dedupeKey: `alert:${alert.id}`, alertId: alert.id })),
        (context, items) => alertMessage(context, alerts.filter((alert) => items.some((item) => item.alertId === alert.id)), profile),
      ),
    );
  }
  return outcomes;
}
