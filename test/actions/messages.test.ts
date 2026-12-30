import { beforeEach, describe, expect, it, vi } from "vitest";

type Reply = { data?: unknown; error?: { code?: string; message: string } | null };
const mocks = vi.hoisted(() => ({
  brand: { current: { id: "brand-1" } as { id: string } | null },
  queue: { current: true },
  live: { current: true },
  enqueue: vi.fn(),
  rpc: vi.fn(),
  /** Every write, in order, and what the database answers to each. */
  writes: [] as { table: string; op: string; row: unknown; where: unknown[] }[],
  replies: [] as Reply[],
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/dal", () => ({ requireUser: vi.fn(), getBrand: async () => mocks.brand.current }));
vi.mock("@/lib/pipeline-mode", () => ({ isPipelineLive: async () => mocks.live.current }));
vi.mock("@/lib/queue/intake", () => ({ enqueue: mocks.enqueue, isQueueConfigured: () => mocks.queue.current }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: mocks.rpc,
    from: (table: string) => {
      const builder: Record<string, unknown> = {
        then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: null, error: null, ...mocks.replies.shift() }).then(resolve),
        select: () => builder,
        eq: (...where: unknown[]) => (mocks.writes.at(-1)!.where.push(where), builder),
      };
      for (const op of ["insert", "update"]) builder[op] = (row: unknown) => (mocks.writes.push({ table, op, row, where: [] }), builder);
      return builder;
    },
  }),
}));

const { connectSlack, disconnectSlack, sendTest, setDelivery } = await import("@/app/actions/delivery");
const { noteAction } = await import("@/app/actions/follow-ups");
const { requestReviewBrief } = await import("@/app/actions/review-briefs");

const HOOK = "https://hooks.slack.com/services/T000/B000/abcdef";
const ID = "b87e2d6e-d728-499e-a1c5-ef6fc34bda74";
const TAKEN = { error: { code: "23505", message: "duplicate key" } };

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(mocks.brand, { current: { id: "brand-1" } });
  mocks.queue.current = true;
  mocks.live.current = true;
  mocks.writes.length = 0;
  mocks.replies.length = 0;
  mocks.enqueue.mockResolvedValue("job");
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("where alerts are sent", () => {
  it("changes only the login's own brand", async () => {
    mocks.replies.push({ data: [{ brand_id: "brand-1" }] });
    expect(await setDelivery("email_on", true)).toEqual({ ok: true, notice: null });
    expect(mocks.writes).toEqual([{ table: "brand_delivery", op: "update", row: { email_on: true }, where: [["brand_id", "brand-1"]] }]);
  });

  it("adds the settings the first time, and copes with another tab getting there first", async () => {
    mocks.replies.push({ data: [] }, TAKEN, { data: [{ brand_id: "brand-1" }] });
    expect((await connectSlack(` ${HOOK} `)).ok).toBe(true);
    expect(mocks.writes.map((w) => w.op)).toEqual(["update", "insert", "update"]);
    expect(mocks.writes[1].row).toEqual({ slack_webhook: HOOK });
  });

  it("forgets the Slack address when it is disconnected", async () => {
    mocks.replies.push({ data: [{ brand_id: "brand-1" }] });
    await disconnectSlack();
    expect(mocks.writes[0].row).toEqual({ slack_webhook: null });
  });

  it.each([
    ["an unknown setting", () => setDelivery("email", true)],
    ["somebody else's address", () => setDelivery("email", "me@evil.example")],
    ["a setting that is neither on nor off", () => setDelivery("email_on", "yes")],
    ["an address that isn't Slack's", () => connectSlack("https://evil.example/services/T/B/x")],
    ["one that only looks like it", () => connectSlack("https://hooks.slack.com.evil.example/services/T/B/x")],
    ["nothing", () => connectSlack(undefined)],
    ["a test to somewhere unknown", () => sendTest("sms")],
  ])("refuses %s", async (_what, act) => {
    expect((await act()).ok).toBe(false);
    expect(mocks.writes).toEqual([]);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("never shows a database error", async () => {
    mocks.replies.push({ error: { message: 'relation "brand_delivery" does not exist' } });
    expect(await setDelivery("weekly_on", false)).toEqual({ ok: false, error: "Couldn't save that. Try again." });
  });
});

describe("a test message", () => {
  it("goes once a minute to one place, and says when nothing will be sent yet", async () => {
    expect(await sendTest("slack")).toMatchObject({ ok: true });
    expect(mocks.enqueue).toHaveBeenCalledWith("send_message", expect.objectContaining({ kind: "test", brandId: "brand-1", channel: "slack" }), { singletonKey: "test:brand-1:slack", singletonSeconds: 60 });
    mocks.live.current = false;
    expect(await sendTest("email")).toMatchObject({ ok: true, notice: expect.stringContaining("paused") });
    mocks.enqueue.mockResolvedValue(null);
    expect(await sendTest("email")).toMatchObject({ ok: false, error: expect.stringContaining("less than a minute") });
  });
});

describe("noting what they did with an alert", () => {
  it("keeps the first action, and the newest draft they copied", async () => {
    mocks.replies.push(TAKEN, {});
    await noteAction(5, "copy_draft", ID);
    expect(mocks.writes).toMatchObject([
      { op: "insert", row: { alert_id: 5, first_action: "copy_draft", draft_id: ID } },
      { op: "update", row: { draft_id: ID }, where: [["alert_id", 5]] },
    ]);
  });

  it("changes nothing the second time without a draft, and ignores nonsense", async () => {
    mocks.replies.push(TAKEN);
    await noteAction(5, "rival_link");
    expect(mocks.writes).toHaveLength(1);
    await noteAction("5", "rival_link");
    await noteAction(5, "opened_email");
    expect(mocks.writes).toHaveLength(1);
  });

  it("never gets in the way when it fails", async () => {
    mocks.replies.push({ error: { message: "down" } });
    await expect(noteAction(5, "ad_link")).resolves.toBeUndefined();
  });
});

describe("asking for a review brief", () => {
  const answers = (outcome: string, brief_id: string | null = null) => mocks.rpc.mockResolvedValue({ data: [{ outcome, brief_id }], error: null });

  it("queues the one the database allowed", async () => {
    answers("claimed", "brief-1");
    expect(await requestReviewBrief(ID)).toEqual({ ok: true, notice: null });
    expect(mocks.enqueue).toHaveBeenCalledWith("build_review_brief", { briefId: "brief-1" }, { singletonKey: "brief-1" });
  });

  it.each([["off", "switched on"], ["limit", "this month"], ["unknown", "does not exist"], ["something new", "does not exist"]])("starts nothing when the answer is %s", async (outcome, words) => {
    answers(outcome);
    expect(await requestReviewBrief(ID)).toEqual({ ok: false, error: expect.stringContaining(words) });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("does not pay again for one that is still fresh", async () => {
    answers("saved");
    expect((await requestReviewBrief(ID)).ok).toBe(true);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("does not ask the database about something that isn't an id", async () => {
    expect((await requestReviewBrief("1; drop table")).ok).toBe(false);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
