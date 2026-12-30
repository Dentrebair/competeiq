import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  enqueue: vi.fn(),
  setSchedule: vi.fn(),
  clearSchedule: vi.fn(),
  isQueueConfigured: vi.fn(),
  isPipelineLive: vi.fn(),
  calls: [] as { table: string; op: string; args: unknown[] }[],
  lastRun: { current: null as { started_at: string } | null },
  competitor: { current: null as Record<string, unknown> | null },
  readStore: vi.fn(),
  checkShopifyCompat: vi.fn(),
  maxCompetitors: { current: 2 },
  /** Whether the brand has a check left today. */
  claim: { current: { data: true as boolean | null, error: null as { message: string } | null } },
  rpc: vi.fn(),
}));

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/dal", () => ({ requireUser: vi.fn(), getBrand: async () => ({ id: "brand-1", maxCompetitors: mocks.maxCompetitors.current }) }));
vi.mock("@/lib/pipeline-mode", () => ({ isPipelineLive: mocks.isPipelineLive }));
vi.mock("@/lib/store-compat", () => ({ checkShopifyCompat: mocks.checkShopifyCompat }));
vi.mock("@/lib/store-reader", async (original) => ({
  ...(await original<typeof import("@/lib/store-reader")>()),
  readStore: mocks.readStore,
}));
vi.mock("@/lib/queue/intake", () => ({
  enqueue: mocks.enqueue,
  setSchedule: mocks.setSchedule,
  clearSchedule: mocks.clearSchedule,
  isQueueConfigured: mocks.isQueueConfigured,
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string) => {
      mocks.rpc(name);
      return mocks.claim.current;
    },
    from: (table: string) => {
      const row = table === "scrape_runs" ? mocks.lastRun.current : table === "competitors" ? mocks.competitor.current : null;
      const result = { data: row, error: null };
      const builder: Record<string, unknown> = {};
      for (const op of ["select", "insert", "update", "delete", "eq", "not", "order", "limit"]) {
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

const { addCompetitor, deleteCompetitor, runCompetitorNow, setAutomaticChecks, setFacebookPage, updateMonitoringScope, updateSignalConfig } = await import("@/app/actions/competitors");

const ID = "b87e2d6e-d728-499e-a1c5-ef6fc34bda74";

beforeEach(() => {
  vi.clearAllMocks();
  mocks.calls.length = 0;
  mocks.lastRun.current = null;
  mocks.competitor.current = { id: ID };
  mocks.maxCompetitors.current = 2;
  mocks.claim.current = { data: true, error: null };
  mocks.readStore.mockResolvedValue({ reachable: true, platform: "shopify", source: "confirmed", url: "https://acme.example", note: "" });
  mocks.checkShopifyCompat.mockResolvedValue({ status: "ok", reasons: [], evidence: null, checkedAt: "" });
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

describe("setAutomaticChecks", () => {
  const saved = () => mocks.calls.find((c) => c.table === "competitors" && c.op === "update")?.args[0];

  it("saves the switch, and clears the schedule when it is off", async () => {
    mocks.competitor.current = { id: ID, active: true, auto_check: false };
    expect(await setAutomaticChecks(ID, false)).toEqual({ ok: true, error: null, warning: null });
    expect(saved()).toEqual({ auto_check: false });
    expect(mocks.clearSchedule).toHaveBeenCalledWith("start_scrape", ID);
    expect(mocks.setSchedule).not.toHaveBeenCalled();
  });

  it("says they are waiting when switched on while the pipeline is paused", async () => {
    mocks.competitor.current = { id: ID, active: true, auto_check: true };
    expect((await setAutomaticChecks(ID, true)).warning).toMatch(/Monitoring is switched off/);
    mocks.isPipelineLive.mockResolvedValue(true);
    expect((await setAutomaticChecks(ID, true)).warning).toBeNull();
  });

  it("refuses a bad id or value without writing", async () => {
    expect((await setAutomaticChecks("nope", true)).ok).toBe(false);
    expect((await setAutomaticChecks(ID, "yes" as never)).ok).toBe(false);
    expect(saved()).toBeUndefined();
  });
});

describe("the Facebook page their ads are looked up on", () => {
  const saved = () => mocks.calls.find((c) => c.table === "competitors" && c.op === "update")?.args[0];

  it.each([["facebook.com/acme"], ["https://www.facebook.com/acme/?ref=share"], [" https://m.facebook.com/acme "]])("is tidied up from %s", async (typed) => {
    await setFacebookPage(ID, typed);
    expect(saved()).toEqual({ facebook_page_url: "https://www.facebook.com/acme" });
  });

  it("is cleared when left empty", async () => {
    await setFacebookPage(ID, "  ");
    expect(saved()).toEqual({ facebook_page_url: null });
  });

  it.each([["https://evil.example/facebook.com/acme"], ["https://facebook.com.evil.example/acme"], ["javascript:alert(1)"], ["https://www.facebook.com/sharer/sharer.php"]])("refuses %s", async (typed) => {
    expect((await setFacebookPage(ID, typed)).error).toContain("isn't a Facebook page");
    expect(saved()).toBeUndefined();
  });

  it("says so when the competitor is not theirs", async () => {
    // The database's own rules match no row for another brand's competitor.
    expect((await setFacebookPage(ID, "facebook.com/acme")).error).toContain("does not exist");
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
      { competitorId: ID, signalTypes: ["sku_price_change", "catalog_change"], trigger: "manual" },
      { singletonKey: `manual:${ID}` },
    );
  });

  it("enforces the wait between two checks from the last real run", async () => {
    mocks.isPipelineLive.mockResolvedValue(true);
    mocks.lastRun.current = { started_at: new Date(Date.now() - 2 * 3_600_000).toISOString() };

    const result = await runCompetitorNow(ID);

    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/once every 24 hours/);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("refuses a competitor that is not this brand's, before the queue is touched", async () => {
    mocks.competitor.current = null;
    expect(await runCompetitorNow(ID)).toMatchObject({ ok: false, error: "That competitor does not exist." });
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it.each([
    ["today's checks are used up", { data: false, error: null }, /used today's checks/],
    ["the limit cannot be read", { data: null, error: { message: "down" } }, /Couldn't check today's limit/],
  ])("starts nothing when %s", async (_label, answer, message) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.isPipelineLive.mockResolvedValue(true);
    mocks.claim.current = answer;
    expect((await runCompetitorNow(ID)).error).toMatch(message);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("takes one of today's checks only once the pipeline is live", async () => {
    await runCompetitorNow(ID);
    expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.isPipelineLive.mockResolvedValue(true);
    expect((await runCompetitorNow(ID)).ok).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("claim_check");
  });

  it("does not count a run the pre-check refused toward the cooldown", async () => {
    mocks.isPipelineLive.mockResolvedValue(true);

    await runCompetitorNow(ID);

    const exclusion = mocks.calls.find((c) => c.table === "scrape_runs" && c.op === "not");
    expect(exclusion?.args).toEqual(["run_id", "like", "blocked:%"]);
  });
});

describe("adding a competitor", () => {
  const add = (fields: Record<string, string>) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ name: "Acme", url: "https://acme.example", ...fields })) form.set(key, value);
    return addCompetitor({ ok: false, error: null, warning: null }, form);
  };
  const inserted = () => mocks.calls.find((c) => c.table === "competitors" && c.op === "insert")?.args[0];

  beforeEach(() => {
    mocks.isPipelineLive.mockResolvedValue(true);
    mocks.competitor.current = { id: ID, active: true, auto_check: false };
  });

  it("reads nothing and saves nothing until the owner has chosen how many products", async () => {
    const result = await add({});

    expect(result).toMatchObject({ ok: false, error: "Choose how many products to monitor." });
    expect(mocks.readStore).not.toHaveBeenCalled();
    expect(inserted()).toBeUndefined();
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("saves the choice, then starts the first check at once", async () => {
    const result = await add({ products: "10" });

    expect(inserted()).toEqual({
      name: "Acme",
      domain: "acme.example",
      url: "https://acme.example",
      scope_mode: "count",
      scope_limit: 10,
      scope_handles: [],
    });
    expect(mocks.enqueue).toHaveBeenCalledWith(
      "start_scrape",
      { competitorId: ID, trigger: "manual" },
      { singletonKey: `manual:${ID}` },
    );
    expect(mocks.setSchedule).not.toHaveBeenCalled();
    expect(result).toEqual({ ok: true, error: null, warning: null, startedId: ID });
  });

  it("says the first check is waiting, rather than starting, while monitoring is switched off", async () => {
    mocks.isPipelineLive.mockResolvedValue(false);

    const result = await add({ products: "whole_store" });

    expect(mocks.enqueue).toHaveBeenCalledTimes(1);
    expect(result.startedId).toBeUndefined();
    expect(result.warning).toMatch(/first check will run when it is switched on/);
  });

  it("keeps the competitor, and says what to do, when the first check cannot be queued", async () => {
    mocks.enqueue.mockRejectedValue(new Error("connection refused"));

    const result = await add({ products: "10" });

    expect(result.ok).toBe(true);
    expect(result.startedId).toBeUndefined();
    expect(result.warning).toBeTruthy();
  });
});

describe("deleteCompetitor", () => {
  it("stops the schedule, then deletes", async () => {
    expect(await deleteCompetitor(ID)).toEqual({ ok: true, error: null, warning: null });
    expect(mocks.clearSchedule).toHaveBeenCalledWith("start_scrape", ID);
    expect(mocks.calls.some((c) => c.table === "competitors" && c.op === "delete")).toBe(true);
  });

  it.each([["another brand's competitor", ID], ["a bad id", "nope"]])("leaves the schedule of %s alone", async (_label, id) => {
    mocks.competitor.current = null;
    expect(await deleteCompetitor(id)).toMatchObject({ ok: false, error: "That competitor does not exist." });
    expect(mocks.clearSchedule).not.toHaveBeenCalled();
    expect(mocks.calls.some((c) => c.op === "delete")).toBe(false);
  });
});

describe("changing how many products to monitor", () => {
  const saved = { domain: "acme.example", scope_mode: "whole_store", scope_limit: null, scope_handles: [] };
  const update = () => mocks.calls.find((c) => c.table === "competitors" && c.op === "update")?.args[0];

  it("saves a valid choice without starting a check", async () => {
    mocks.competitor.current = saved;
    const result = await updateMonitoringScope(ID, { choice: "custom", custom: "37", links: "" });

    expect(result.ok).toBe(true);
    expect(update()).toEqual({ scope_mode: "count", scope_limit: 37, scope_handles: [] });
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("refuses links to another store, an unknown competitor and a bad id", async () => {
    const links = { choice: "specific", custom: "", links: "https://other.example/products/tee" };
    mocks.competitor.current = null;
    expect((await updateMonitoringScope(ID, links)).ok).toBe(false);
    mocks.competitor.current = saved;
    expect((await updateMonitoringScope(ID, links)).error).toMatch(/not a product link on acme.example/);
    expect((await updateMonitoringScope("nope", links)).ok).toBe(false);
    expect(update()).toBeUndefined();
  });

  it("writes nothing when the whole store is chosen again, so no launch is missed", async () => {
    mocks.competitor.current = saved;
    expect((await updateMonitoringScope(ID, { choice: "whole_store", custom: "", links: "" })).ok).toBe(true);
    expect(update()).toBeUndefined();
  });
});
