import type { Job } from "pg-boss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ recordCheckCost: vi.fn(), recordLookupCost: vi.fn(), recordWorkerAiUse: vi.fn() }));
const queue = vi.hoisted(() => ({ enqueueFromWorker: vi.fn() }));
vi.mock("@/worker/db", () => db);
vi.mock("@/worker/queue-client", () => queue);

const { saveRunCost, savePaidLookup } = await import("@/worker/spend");
const { recordRunCost } = await import("@/worker/handlers/record-run-cost");

type Data = Parameters<typeof recordRunCost>[0][number]["data"];
const run = (data: Data) => recordRunCost([{ id: "j", name: "record_run_cost", data } as Job<Data>]);
const apifySays = (usageTotalUsd: unknown, status = 200) =>
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ data: { id: "run-1", status: "SUCCEEDED", usageTotalUsd } }, { status })));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  process.env.APIFY_API_TOKEN = "t";
});
afterEach(() => vi.unstubAllGlobals());

describe("what an Apify run cost", () => {
  it("is not read the moment the run ends, when Apify still says 0", async () => {
    await saveRunCost("run-1");
    await savePaidLookup("b1", "meta_ads", "run-2");
    expect(queue.enqueueFromWorker.mock.calls).toEqual([
      ["record_run_cost", { runId: "run-1" }, { startAfter: 300, singletonKey: "run-1" }],
      ["record_run_cost", { runId: "run-2", lookup: { brandId: "b1", purpose: "meta_ads" } }, { startAfter: 300, singletonKey: "run-2" }],
    ]);
  });

  it("never fails the work it is the receipt for", async () => {
    queue.enqueueFromWorker.mockRejectedValueOnce(new Error("queue down"));
    await expect(saveRunCost("run-1")).resolves.toBeUndefined();
  });

  it("is written down for a check, or for the brand that asked for a lookup", async () => {
    apifySays(0.012);
    await run({ runId: "run-1" });
    expect(db.recordCheckCost).toHaveBeenCalledExactlyOnceWith("run-1", 0.012);
    apifySays(0.174);
    await run({ runId: "run-2", lookup: { brandId: "b1", purpose: "meta_ads" } });
    expect(db.recordLookupCost).toHaveBeenCalledExactlyOnceWith("b1", "meta_ads", "run-2", 0.174);
  });

  it("is left out rather than guessed when Apify does not say, and tried again when it cannot be reached", async () => {
    apifySays(undefined);
    await run({ runId: "run-1" });
    expect(db.recordCheckCost).not.toHaveBeenCalled();
    apifySays(null, 502);
    await expect(run({ runId: "run-1" })).rejects.toThrow(/502/);
  });
});
