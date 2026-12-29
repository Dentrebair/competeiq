import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ updateScrapeRunStatus: vi.fn(), recordCheckCost: vi.fn(), recordWorkerAiUse: vi.fn() }));
const queue = vi.hoisted(() => ({ enqueueFromWorker: vi.fn() }));
vi.mock("@/worker/db", () => db);
vi.mock("@/worker/queue-client", () => queue);

const { followRun, FOLLOW_INTERVAL_MS, FOLLOW_MAX_MS } = await import("@/worker/follow-run");

const respond = (...statuses: (string | Error)[]) => {
  const queueOfStatuses = [...statuses];
  const fetchMock = vi.fn(async () => {
    const next = queueOfStatuses.shift() ?? "RUNNING";
    if (next instanceof Error) throw next;
    return new Response(JSON.stringify({ data: { status: next, usageTotalUsd: 0.002 } }), { status: 200 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  process.env.APIFY_API_TOKEN = "t";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("followRun", () => {
  it("hands a finished run to process_apify_run as soon as Apify says it succeeded", async () => {
    const fetchMock = respond("RUNNING", "SUCCEEDED");
    const done = followRun("run-1");
    await vi.advanceTimersByTimeAsync(FOLLOW_INTERVAL_MS * 2);
    await done;
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(queue.enqueueFromWorker).toHaveBeenCalledWith("process_apify_run", { runId: "run-1" });
  });

  it("writes a definite failure itself", async () => {
    respond("FAILED");
    const done = followRun("run-2");
    await vi.advanceTimersByTimeAsync(FOLLOW_INTERVAL_MS);
    await done;
    expect(db.updateScrapeRunStatus).toHaveBeenCalledWith("run-2", "failed", "Apify run failed.", undefined, "FAILED");
    // Nothing else will look at this run again, so this is where its cost is saved.
    expect(db.recordCheckCost).toHaveBeenCalledExactlyOnceWith("run-2", 0.002);
    expect(queue.enqueueFromWorker).not.toHaveBeenCalled();
  });

  it("survives a failed check and keeps going", async () => {
    respond(new Error("network"), "SUCCEEDED");
    const done = followRun("run-3");
    await vi.advanceTimersByTimeAsync(FOLLOW_INTERVAL_MS * 2);
    await done;
    expect(queue.enqueueFromWorker).toHaveBeenCalledOnce();
  });

  it("gives up at the deadline, leaving the run to the sweep, without writing anything", async () => {
    respond();
    const done = followRun("run-4");
    await vi.advanceTimersByTimeAsync(FOLLOW_MAX_MS + FOLLOW_INTERVAL_MS * 2);
    await done;
    expect(queue.enqueueFromWorker).not.toHaveBeenCalled();
    expect(db.updateScrapeRunStatus).not.toHaveBeenCalled();
  });

  it("never throws, even if handing off fails", async () => {
    respond("SUCCEEDED");
    queue.enqueueFromWorker.mockRejectedValue(new Error("queue down"));
    const done = followRun("run-5");
    await vi.advanceTimersByTimeAsync(FOLLOW_INTERVAL_MS);
    await expect(done).resolves.toBeUndefined();
  });
});
