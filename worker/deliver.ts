import { renderEmail } from "@/lib/notify/email";
import { linkSecret, type LinkSource } from "@/lib/notify/links";
import type { MessageContext } from "@/lib/notify/messages";
import type { Message } from "@/lib/notify/message";
import { renderSlack } from "@/lib/notify/slack";

import { log } from "./log";
import { claimDeliveries, settleDeliveries, type Destination } from "./db/messages";

/** Sending one message to one place, once. */

const TIMEOUT_MS = 15_000;

/** Will not work however often it is tried. The words are shown to the owner in Store setup. */
class Refused extends Error {}
/** May well work in a minute. */
class TryLater extends Error {}

/** What the worker needs before it can send anything at all, or why it cannot. */
export function messageContext(brandId: string, source: LinkSource): MessageContext {
  const secret = linkSecret();
  const appUrl = process.env.APP_URL?.trim().replace(/\/+$/, "");
  if (!secret) throw new Refused("Sending isn't set up on the server yet (LINK_SIGNING_SECRET is missing or shorter than 32 characters).");
  if (!appUrl) throw new Refused("Sending isn't set up on the server yet (APP_URL is missing).");
  return { brandId, source, secret, appUrl };
}

async function post(url: string, init: { headers?: Record<string, string>; body: object }, name: string): Promise<Response> {
  try {
    return await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...init.headers },
      body: JSON.stringify(init.body),
      // Neither service redirects. Following one would take the key, or the message, elsewhere.
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // The reason is dropped on purpose: it can hold the address, and a Slack address is a secret.
    throw new TryLater(`Couldn't reach ${name}.`);
  }
}

const busy = (response: Response) => response.status === 429 || response.status >= 500;

async function sendEmail(to: string, message: Message, id: string): Promise<void> {
  const key = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!key || !from) throw new Refused(`Email isn't set up on the server yet (${key ? "EMAIL_FROM" : "RESEND_API_KEY"} is missing).`);
  const { subject, html, text } = renderEmail(message);
  const response = await post(
    "https://api.resend.com/emails",
    {
      // Resend sends one email per key, so a try that got through before it failed here is not repeated.
      headers: { Authorization: `Bearer ${key}`, "Idempotency-Key": id },
      body: { from, to: [to], subject, html, text },
    },
    "the email service",
  );
  if (response.ok) return;
  if (busy(response)) throw new TryLater("The email service is busy.");
  if (response.status === 401 || response.status === 403) {
    throw new Refused("The email service refused our account. Check RESEND_API_KEY, and that the sending domain is verified.");
  }
  throw new Refused(`The email service refused the message (${response.status}).`);
}

async function sendSlack(webhook: string, message: Message): Promise<void> {
  const response = await post(webhook, { body: renderSlack(message) }, "Slack");
  if (response.ok) return;
  if (busy(response)) throw new TryLater("Slack is busy.");
  if ([403, 404, 410].includes(response.status)) throw new Refused("Slack no longer accepts this address. Connect it again in Store setup.");
  throw new Refused(`Slack refused the message (${response.status}).`);
}

export type Item = { dedupeKey: string; alertId?: number };
export type SendOutcome = "sent" | "nothing" | "refused" | "later";

/**
 * Send what `build` makes of the items nobody has sent yet. `later` means it is worth trying
 * again; everything else is final. Never throws for the message itself.
 */
export async function deliver(
  to: Destination,
  channel: LinkSource,
  kind: "alert" | "check_in" | "weekly" | "test",
  items: Item[],
  build: (context: MessageContext, items: Item[]) => Message | null,
): Promise<SendOutcome> {
  const claims = await claimDeliveries(to.brand_id, channel, kind, items);
  if (claims.length === 0) return "nothing";
  const ids = claims.map((claim) => claim.id);
  const taken = new Set(claims.map((claim) => claim.dedupe_key));
  try {
    const message = build(messageContext(to.brand_id, channel), items.filter((item) => taken.has(item.dedupeKey)));
    if (!message) throw new Refused("There was nothing left to send.");
    if (channel === "email") await sendEmail(to.email!, message, ids[0]);
    else await sendSlack(to.slack_webhook!, message);
  } catch (error) {
    const known = error instanceof Refused || error instanceof TryLater;
    await settleDeliveries(ids, known ? error.message : "Something went wrong on our side.");
    log("message_not_sent", { brandId: to.brand_id, channel, kind, reason: error instanceof Error ? error.message : "unknown" });
    if (!known) throw error;
    return error instanceof TryLater ? "later" : "refused";
  }
  await settleDeliveries(ids, null);
  log("message_sent", { brandId: to.brand_id, channel, kind, items: items.length });
  return "sent";
}
