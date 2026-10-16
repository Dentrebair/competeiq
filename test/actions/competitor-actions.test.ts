import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enqueue: vi.fn(),
  setSchedule: vi.fn(),
  clearSchedule: vi.fn(),
  isQueueConfigured: vi.fn(),
  isPipelineLive: vi.fn(),
  calls: [] as { table: string; op: string; args: unknown[] }[],
  lastRun: { current: null as { started_at: string } | null },
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/dal", () => ({ requireUser: vi.fn() }));
vi.mock("@/lib/pipeline-mode", () => ({ isPipelineLive: mocks.isPipelineLive }));
vi.mock("@/lib/store-compat", () => ({ checkShopifyCompat: vi.fn() }));
vi.mock("@/lib/queue/intake", () => ({
  enqueue: mocks.enqueue,
  setSchedule: mocks.setSchedule,
  clearSchedule: mocks.clearSchedule,
  isQueueConfigured: mocks.isQueueConfigured,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => {
      const result = { data: table === "scrape_runs" ? mocks.lastRun.current : null, error: null };
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "update", "eq", "not", "order", "limit"]) {
        builder[op] = (...args: unknown[]) => {
          mocks.calls.push({ table, op, args });
          return builder;
        };
      }
      builder.maybeSingle = () => Promise.resolve(result);
      builder.single = () => Promise.resolve(result);
      builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: [], error: null });
      return builder;
    },
  }),
}));

const { runCompetitorNow, updateSignalConfig } = await import("@/app/actions/competitors");

const ID = "b87e2d6e-d728-499e-a1c5-ef6fc34bda74";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.calls.length = 0;
  mocks.lastRun.current = null;
  mocks.isQueueConfigured.mockReturnValue(true);
  mocks.isPipelineLive.mockResolvedValue(false);
  mocks.enqueue.mockResolvedValue("job");
  mocks.setSchedule.mockResolvedValue(undefined);
});

describe("updateSignalConfig validation", () => {
  it.each([
    ["a cadence that cannot become a cron", { frequency_hours: 30 }],
    ["a cadence above the maximum", { frequency_hours: 200 }],
    ["a non-integer cadence", { frequency_hours: 1.5 }],
    ["a non-boolean enabled", { enabled: "yes" as unknown as boolean }],
    ["an empty change", {}],
  ])("refuses %s before writing anything", async (_label, patch) => {
    const result = await updateSignalConfig(ID, "sku_price_change", patch);

    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(mocks.calls.filter((c) => c.op === "update")).toHaveLength(0);
  });

  it("refuses an id that is not a UUID and a signal that does not exist", async () => {
    expect((await updateSignalConfig("not-a-uuid", "sku_price_change", { enabled: true })).ok).toBe(false);
    expect((await updateSignalConfig(ID, "made_up" as never, { enabled: true })).ok).toBe(false);
    expect(mocks.calls.filter((c) => c.op === "update")).toHaveLength(0);
  });

  it("writes only the validated fields", async () => {
    const result = await updateSignalConfig(ID, "sku_price_change", { frequency_hours: 24, enabled: true });

    expect(result.ok).toBe(true);
    const update = mocks.calls.find((c) => c.op === "update");
    expect(update?.args[0]).toEqual({ frequency_hours: 24, enabled: true });
  });
});

describe("runCompetitorNow validation", () => {
  it.each([
    ["an id that is not a UUID", "nope", undefined],
    ["an empty signal selection", ID, []],
    ["an unknown signal", ID, ["made_up"]],
    ["a signal no integration collects yet", ID, ["newsletter"]],
  ])("refuses %s without queuing", async (_label, id, signals) => {
    const result = await runCompetitorNow(id, signals as never);

    expect(result.ok).toBe(false);
    expect(result.error).toBeTruthy();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("queues a valid run with its signals", async () => {
    const result = await runCompetitorNow(ID, ["sku_price_change", "catalog_change"]);

    expect(result.ok).toBe(true);
    expect(mocks.enqueue).toHaveBeenCalledWith(
      "start_scrape",
      { competitorId: ID, signalTypes: ["sku_price_change", "catalog_change"] },
      { singletonKey: ID },
    );
  });

  it("enforces the free-tier cooldown from the last real run", async () => {
    mocks.isPipelineLive.mockResolvedValue(true);
    mocks.lastRun.current = { started_at: new Date(Date.now() - 2 * 3_600_000).toISOString() };

    const result = await runCompetitorNow(ID);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/once every 24h/);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("does not count a run the pre-check refused toward the cooldown", async () => {
    mocks.isPipelineLive.mockResolvedValue(true);

    await runCompetitorNow(ID);

    const exclusion = mocks.calls.find((c) => c.table === "scrape_runs" && c.op === "not");
    expect(exclusion?.args).toEqual(["run_id", "like", "blocked:%"]);
  });
});
