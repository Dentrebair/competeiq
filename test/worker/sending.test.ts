import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Alert } from "@/lib/types/database";

const db = vi.hoisted(() => ({
  claimDeliveries: vi.fn(), settleDeliveries: vi.fn(), getAlerts: vi.fn(), getDestination: vi.fn(), getDestinations: vi.fn(),
  getAlertsToAskAbout: vi.fn(), getAlertsActedOn: vi.fn(), getAlertsBetween: vi.fn(), askedRecently: vi.fn(), markAsked: vi.fn(),
}));
vi.mock("@/worker/db/messages", () => ({
  ...db,
  channelsOf: (to: { email: string | null; slack_webhook: string | null }) => [...(to.email ? ["email"] : []), ...(to.slack_webhook ? ["slack"] : [])],
}));
const reviews = vi.hoisted(() => ({ requestDueBriefs: vi.fn(), getFreshBriefs: vi.fn() }));
vi.mock("@/worker/db/reviews", () => reviews);
const queue = vi.hoisted(() => ({ enqueueFromWorker: vi.fn() }));
vi.mock("@/worker/queue-client", () => queue);
const logged: string[] = [];
vi.spyOn(console, "log").mockImplementation((line: string) => void logged.push(line));
vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push(line));

const { sendMessage } = await import("@/worker/handlers/send-message");
const { sendFollowUps } = await import("@/worker/handlers/send-follow-ups");

const SLACK = "https://hooks.slack.com/services/T000/B000/verysecret";
const BOTH = { brand_id: "b1", email: "owner@example.com", slack_webhook: SLACK, weekly_on: true };
const alert = (id: number, over: Partial<Alert> = {}) =>
  ({ id, created_at: "2026-12-24T00:00:00Z", competitor_name: "Rival", signal_type: "inventory_status", severity: "high", summary: "Sold out.", impact: "i", recommended_action: "r", product_title: "A", product_url: null, ai_available: true, event: "sold_out", facts: {}, move_channel: "store", ...over }) as Alert;
const job = <T,>(data: T) => [{ data }] as never;
const alerts = job({ kind: "alerts", brandId: "b1", alertIds: ["1", "2"] });

let sent: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[];
const answer = (statusOf: (url: string) => number) => {
  sent = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    sent.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(String(init.body)) });
    return new Response("{}", { status: statusOf(url) });
  }));
};

beforeEach(() => {
  vi.clearAllMocks();
  logged.length = 0;
  vi.stubEnv("LINK_SIGNING_SECRET", "a-test-secret-that-is-long-enough-to-use");
  vi.stubEnv("APP_URL", "https://app.example/");
  vi.stubEnv("RESEND_API_KEY", "re_secret");
  vi.stubEnv("EMAIL_FROM", "REAL-LEAD <alerts@app.example>");
  db.getDestination.mockResolvedValue(BOTH);
  db.getDestinations.mockResolvedValue([BOTH]);
  db.getAlerts.mockResolvedValue([alert(1), alert(2)]);
  db.claimDeliveries.mockImplementation(async (_b, channel, _k, items: { dedupeKey: string }[]) => items.map((m, i) => ({ id: `${channel}-${i}`, dedupe_key: m.dedupeKey })));
  for (const read of [db.getAlertsToAskAbout, db.getAlertsActedOn, db.getAlertsBetween, reviews.requestDueBriefs, reviews.getFreshBriefs]) read.mockResolvedValue([]);
  db.askedRecently.mockResolvedValue(false);
  answer(() => 200);
});

describe("sending alerts", () => {
  it("sends one message to each place for one check, and marks every alert in it", async () => {
    await sendMessage(alerts);
    expect(sent.map((s) => s.url)).toEqual(["https://api.resend.com/emails", SLACK]);
    expect(sent[0]).toMatchObject({ headers: { Authorization: "Bearer re_secret", "Idempotency-Key": "email-0" }, body: { to: ["owner@example.com"], from: "REAL-LEAD <alerts@app.example>" } });
    expect(db.settleDeliveries.mock.calls).toEqual([[["email-0", "email-1"], null], [["slack-0", "slack-1"], null]]);
  });

  it("leaves small changes and the first look at a store for the app", async () => {
    db.getAlerts.mockResolvedValue([alert(1, { severity: "low" }), alert(2, { event: "first_check", ai_available: false })]);
    await sendMessage(alerts);
    expect(sent).toEqual([]);
  });

  it("does nothing for a brand that switched both off, and never sends the same alert twice", async () => {
    db.getDestination.mockResolvedValue(null);
    await sendMessage(alerts);
    db.getDestination.mockResolvedValue(BOTH);
    db.claimDeliveries.mockResolvedValue([]);
    await sendMessage(alerts);
    expect(sent).toEqual([]);
  });

  it("tries again later when a service is down, and only fails the one that is", async () => {
    answer((url) => (url === SLACK ? 503 : 200));
    await expect(sendMessage(alerts)).rejects.toThrow("could not be sent yet");
    expect(db.settleDeliveries.mock.calls.map((c) => c[1])).toEqual([null, "Slack is busy."]);
  });

  it.each([
    ["a Slack address that was removed", () => answer((url) => (url === SLACK ? 404 : 200)), "Slack no longer accepts this address. Connect it again in Store setup."],
    ["an email key that is refused", () => answer((url) => (url === SLACK ? 200 : 403)), "The email service refused our account. Check RESEND_API_KEY, and that the sending domain is verified."],
    ["email that is not set up", () => vi.stubEnv("RESEND_API_KEY", ""), "Email isn't set up on the server yet (RESEND_API_KEY is missing)."],
  ])("gives up at once, with the reason, on %s", async (_name, breakIt, reason) => {
    breakIt();
    await sendMessage(alerts);
    expect(db.settleDeliveries.mock.calls.map((c) => c[1])).toContain(reason);
  });

  it("sends nothing unsigned", async () => {
    vi.stubEnv("LINK_SIGNING_SECRET", "short");
    await sendMessage(alerts);
    expect(sent).toEqual([]);
    expect(db.settleDeliveries.mock.calls[0][1]).toContain("LINK_SIGNING_SECRET");
  });

  it("never puts a Slack address, a key or an email address in a log or a saved reason", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { throw new Error(`connect failed ${url}`); }));
    await expect(sendMessage(alerts)).rejects.toThrow();
    const all = [...logged, JSON.stringify(db.settleDeliveries.mock.calls)].join("\n");
    for (const secret of ["verysecret", "re_secret", "owner@example.com"]) expect(all).not.toContain(secret);
  });

  it("sends a test only to the place asked for", async () => {
    await sendMessage(job({ kind: "test", brandId: "b1", channel: "slack", requestId: "t1" }));
    expect(sent.map((s) => s.url)).toEqual([SLACK]);
  });
});

describe("the hourly follow-ups", () => {
  const monday = new Date("2026-12-28T09:05:00Z");
  const tuesday = new Date("2026-12-29T09:05:00Z");

  it("asks about several alerts in one message, once", async () => {
    db.getAlertsToAskAbout.mockResolvedValue([alert(1), alert(2)]);
    await sendFollowUps([], tuesday);
    expect(sent).toHaveLength(2);
    expect(sent[0].body.subject).toBe("How did these 2 go?");
    expect(db.markAsked).toHaveBeenCalledExactlyOnceWith("b1", [1, 2]);
  });

  it("waits when it asked something in the last day, and asks again if nothing got through", async () => {
    db.getAlertsToAskAbout.mockResolvedValue([alert(1)]);
    db.askedRecently.mockResolvedValue(true);
    await sendFollowUps([], tuesday);
    expect(sent).toEqual([]);
    db.askedRecently.mockResolvedValue(false);
    answer(() => 503);
    await sendFollowUps([], tuesday);
    expect(db.markAsked).not.toHaveBeenCalled();
  });

  it("sends the weekly summary on Mondays from eight, only with something in it, and only if wanted", async () => {
    db.getAlertsBetween.mockResolvedValue([alert(1, { event: "launch", severity: "low" })]);
    await sendFollowUps([], tuesday);
    await sendFollowUps([], new Date("2026-12-28T07:05:00Z"));
    expect(sent).toEqual([]);
    await sendFollowUps([], monday);
    expect(sent).toHaveLength(2);
    expect(db.claimDeliveries).toHaveBeenCalledWith("b1", "email", "weekly", [{ dedupeKey: "weekly:2026-12-28" }]);
    expect(db.getAlertsBetween).toHaveBeenCalledWith("b1", new Date("2026-12-21T00:00:00Z"), new Date("2026-12-28T00:00:00Z"));

    answer(() => 200);
    db.getAlertsBetween.mockResolvedValue([]);
    await sendFollowUps([], monday);
    db.getAlertsBetween.mockResolvedValue([alert(1, { event: "launch", severity: "low" })]);
    db.getDestinations.mockResolvedValue([{ ...BOTH, weekly_on: false }]);
    await sendFollowUps([], monday);
    expect(sent).toEqual([]);
  });

  it("does not let one brand's trouble stop the next", async () => {
    db.getDestinations.mockResolvedValue([BOTH, { ...BOTH, brand_id: "b2" }]);
    db.getAlertsToAskAbout.mockRejectedValueOnce(new Error("odd row")).mockResolvedValueOnce([alert(5)]);
    await sendFollowUps([], tuesday);
    expect(db.markAsked).toHaveBeenCalledExactlyOnceWith("b2", [5]);
  });

  it("queues the review briefs that are due, and never a check of a store", async () => {
    reviews.requestDueBriefs.mockResolvedValue(["r1"]);
    await sendFollowUps([], tuesday);
    expect(queue.enqueueFromWorker.mock.calls).toEqual([["build_review_brief", { briefId: "r1" }, { singletonKey: "r1" }]]);
  });
});
