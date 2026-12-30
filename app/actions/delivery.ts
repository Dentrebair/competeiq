"use server";

import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";

import { getBrand, requireUser } from "@/lib/dal";
import type { LinkSource } from "@/lib/notify/links";
import { isSlackWebhook } from "@/lib/notify/slack-address";
import { isPipelineLive } from "@/lib/pipeline-mode";
import { enqueue, isQueueConfigured } from "@/lib/queue/intake";
import { createClient } from "@/lib/supabase/server";
import type { Database } from "@/lib/types/database";
import { QUEUE_NOT_CONFIGURED, userError } from "@/lib/user-messages";

export type DeliveryResult = { ok: true; notice: string | null } | { ok: false; error: string };

type Change = Database["public"]["Tables"]["brand_delivery"]["Update"];

const UNIQUE_VIOLATION = "23505";
const refused = (error: string): DeliveryResult => ({ ok: false, error });

/**
 * Changed first and added only if there is nothing to change. A single "insert or update"
 * would have to read the Slack address back, and no login may (supabase/37).
 */
async function save(change: Change): Promise<DeliveryResult> {
  const brand = await getBrand();
  if (!brand) return refused("Your login isn't linked to a brand.");
  const supabase = await createClient();
  const update = () => supabase.from("brand_delivery").update(change).eq("brand_id", brand.id).select("brand_id");

  let { data, error } = await update();
  if (!error && !data?.length) {
    ({ error } = await supabase.from("brand_delivery").insert(change));
    // Another tab added it in between.
    if (error?.code === UNIQUE_VIOLATION) ({ data, error } = await update());
  }
  if (error) return refused(userError("save_delivery_failed", error.message, "Couldn't save that. Try again."));
  revalidatePath("/store-setup");
  return { ok: true, notice: null };
}

/** Email goes to the address of the login that switches it on. The database fills it in, so no other can be given. */
export async function setDelivery(setting: unknown, on: unknown): Promise<DeliveryResult> {
  await requireUser();
  if ((setting !== "email_on" && setting !== "weekly_on") || typeof on !== "boolean") return refused("That setting wasn't recognised.");
  return save({ [setting]: on });
}

export async function connectSlack(address: unknown): Promise<DeliveryResult> {
  await requireUser();
  const webhook = typeof address === "string" ? address.trim() : "";
  if (!isSlackWebhook(webhook)) return refused("That isn't a Slack webhook address. It starts with https://hooks.slack.com/services/");
  return save({ slack_webhook: webhook });
}

export async function disconnectSlack(): Promise<DeliveryResult> {
  await requireUser();
  return save({ slack_webhook: null });
}

/** One test a minute to each place, so a stuck button cannot flood anybody. */
export async function sendTest(channel: unknown): Promise<DeliveryResult> {
  await requireUser();
  if (channel !== "email" && channel !== "slack") return refused("That isn't somewhere we can send to.");
  if (!isQueueConfigured()) return refused(QUEUE_NOT_CONFIGURED);
  const brand = await getBrand();
  if (!brand) return refused("Your login isn't linked to a brand.");
  try {
    const job = await enqueue(
      "send_message",
      { kind: "test", brandId: brand.id, channel: channel satisfies LinkSource, requestId: randomUUID() },
      { singletonKey: `test:${brand.id}:${channel}`, singletonSeconds: 60 },
    );
    if (!job) return refused("A test was sent less than a minute ago. Wait a moment, then try again.");
  } catch (error) {
    return refused(userError("send_test_failed", error, "Couldn't send the test. Try again in a moment."));
  }
  return {
    ok: true,
    notice: (await isPipelineLive())
      ? "On its way. If it isn't there in a minute, reload this page to see why."
      : "Saved for later: the background worker is paused, so nothing is sent until it is switched on.",
  };
}
