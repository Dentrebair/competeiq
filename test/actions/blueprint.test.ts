import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  profile: { current: { stage: "early_prelaunch" } as { stage: string } | null },
  queue: { current: true },
  live: { current: true },
  spent: { current: 0 },
  insert: { current: { data: { id: "b1", status: "generating" }, error: null } as { data: unknown; error: { code?: string; message: string } | null } },
  updated: { current: [{ id: "b1" }] as { id: string }[] },
  enqueue: vi.fn(),
  rpc: vi.fn(async () => ({ data: 0, error: null })),
  updates: [] as Record<string, unknown>[],
  /** What startMonitoringRivals finds: the comparison, then which of those are still followed. */
  compared: { current: null as { report: { rivals: { id: string }[] } } | null },
  followed: { current: [] as { id: string; name: string }[] },
  auto: vi.fn(),
}));
vi.mock("@/app/actions/competitors", () => ({ setAutomaticChecks: mocks.auto }));

vi.mock("@/lib/dal", () => ({ requireUser: vi.fn(), getBrand: async () => ({ id: "brand-1", maxAiUsdPerDay: 3 }) }));
vi.mock("@/lib/brand-profile", () => ({ readBrandProfile: async () => mocks.profile.current }));
vi.mock("@/lib/pipeline-mode", () => ({ isPipelineLive: async () => mocks.live.current }));
vi.mock("@/lib/queue/intake", () => ({ enqueue: mocks.enqueue, isQueueConfigured: () => mocks.queue.current }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: mocks.rpc,
    from: (table: string) => {
      let answered: unknown = null;
      if (table === "competitors") answered = mocks.followed.current;
      const reading = { data: answered ?? (table === "agent_runs" ? [{ cost_usd: mocks.spent.current }] : (mocks.compared.current ?? { id: "open", status: "generating" })), error: null };
      let answer: unknown = reading;
      const builder: Record<string, unknown> = {
        insert: () => ((answer = mocks.insert.current), builder),
        update: (patch: Record<string, unknown>) => {
          mocks.updates.push(patch);
          answer = { data: mocks.updated.current, error: null };
          return builder;
        },
        single: async () => answer,
        maybeSingle: async () => answer,
        then: (resolve: (value: unknown) => unknown) => Promise.resolve(answer).then(resolve),
      };
      for (const step of ["select", "eq", "gte", "not", "in"]) builder[step] = () => builder;
      return builder;
    },
  }),
}));

const { requestBlueprint, startMonitoringRivals, submitPlanFeedback } = await import("@/app/actions/blueprint");

beforeEach(() => {
  vi.clearAllMocks();
  mocks.profile.current = { stage: "early_prelaunch" };
  mocks.queue.current = true;
  mocks.live.current = true;
  mocks.spent.current = 0;
  mocks.insert.current = { data: { id: "b1", status: "generating" }, error: null };
  mocks.updated.current = [{ id: "b1" }];
  mocks.enqueue.mockResolvedValue("job-1");
  mocks.updates.length = 0;
  mocks.compared.current = null;
  mocks.auto.mockResolvedValue({ ok: true, error: null, warning: null });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("asking for a Blueprint", () => {
  it("queues the comparison, and never a check of anyone's store", async () => {
    expect(await requestBlueprint()).toEqual({ blueprint: { id: "b1", status: "generating" }, error: null, notice: null });
    expect(mocks.enqueue.mock.calls).toEqual([["build_blueprint", { blueprintId: "b1" }, { singletonKey: "b1" }]]);
  });

  it.each<[string, () => void]>([
    ["before Store setup", () => (mocks.profile.current = null)],
    ["for a larger store", () => (mocks.profile.current = { stage: "growth" })],
    ["with no worker to do it", () => (mocks.queue.current = false)],
    ["when today's AI limit is used up", () => (mocks.spent.current = 1)],
  ])("refuses %s", async (_label, arrange) => {
    arrange();
    expect((await requestBlueprint()).error).toBeTruthy();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("joins the one already being built instead of starting another", async () => {
    mocks.insert.current = { data: null, error: { code: "23505", message: "duplicate key" } };
    expect(await requestBlueprint()).toMatchObject({ blueprint: { id: "open" }, error: null });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("lets go of the lock when nothing was queued", async () => {
    mocks.enqueue.mockRejectedValue(new Error("down"));
    expect((await requestBlueprint()).error).toContain("Try again");
    expect(mocks.rpc).toHaveBeenLastCalledWith("reap_stale_blueprints", { max_age: "0 seconds" });
  });

  it("says when the worker is paused", async () => {
    mocks.live.current = false;
    expect((await requestBlueprint()).notice).toContain("paused");
  });
});

describe("answering a plan", () => {
  it("saves a known answer only", async () => {
    expect(await submitPlanFeedback("b1", "implemented")).toEqual({ ok: true });
    expect(mocks.updates[0]).toMatchObject({ plan_feedback: "implemented" });
    expect((await submitPlanFeedback("b1", "loved it")).ok).toBe(false);
    expect(mocks.updates).toHaveLength(1);
  });

  it("says so when the plan is gone", async () => {
    mocks.updated.current = [];
    expect(await submitPlanFeedback("b1", "implemented")).toMatchObject({ ok: false });
  });
});

describe("starting to watch the stores that were compared", () => {
  const [A, B, BLUEPRINT] = ["b87e2d6e-d728-499e-a1c5-ef6fc34bda74", "c87e2d6e-d728-499e-a1c5-ef6fc34bda74", "d87e2d6e-d728-499e-a1c5-ef6fc34bda74"];
  beforeEach(() => {
    mocks.compared.current = { report: { rivals: [{ id: A }, { id: B }] } };
    mocks.followed.current = [{ id: A, name: "Acme" }, { id: B, name: "Bolt" }];
  });

  it("switches on automatic checks for each, and starts no check now", async () => {
    expect(await startMonitoringRivals(BLUEPRINT)).toEqual({ ok: true, notice: undefined });
    expect(mocks.auto.mock.calls).toEqual([[A, true], [B, true]]);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("names the one that could not be switched on, and passes on a warning", async () => {
    mocks.auto.mockResolvedValue({ ok: true, error: null, warning: "Monitoring is switched off." });
    expect(await startMonitoringRivals(BLUEPRINT)).toEqual({ ok: true, notice: "Monitoring is switched off." });
    mocks.auto.mockResolvedValue({ ok: false, error: "Couldn't change automatic checks.", warning: null });
    expect((await startMonitoringRivals(BLUEPRINT)).error).toBe("Acme: Couldn't change automatic checks.");
  });

  it("does nothing for stores they stopped following, or something that isn't a Blueprint", async () => {
    mocks.followed.current = [];
    expect((await startMonitoringRivals(BLUEPRINT)).error).toContain("no longer follow");
    expect((await startMonitoringRivals("b1")).ok).toBe(false);
    expect(mocks.auto).not.toHaveBeenCalled();
  });
});
