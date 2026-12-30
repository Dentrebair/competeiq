import type { Job } from "pg-boss";

import type { JobData } from "@/lib/queue/jobs";

import { log } from "../log";
import { recordAction as saveAction, recordAnswer } from "../db/messages";

/** Write down what an owner did from an email or Slack link. The signed link was checked by the app. */
export async function recordAction(jobs: Job<JobData["record_action"]>[]): Promise<void> {
  for (const { data } of jobs) {
    const { brandId, alertId, source } = data;
    const known = "answer" in data ? await recordAnswer(brandId, alertId, data.answer) : await saveAction(brandId, alertId, data.action, source);
    log(known ? "action_recorded" : "action_ignored", { brandId, alertId, source, what: "answer" in data ? data.answer : data.action });
  }
}
