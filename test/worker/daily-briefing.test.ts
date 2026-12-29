import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ getBriefingNews: vi.fn(), takeDigestLock: vi.fn(), writeDigestFailure: vi.fn() }));
vi.mock("@/worker/db", () => db);
const queue = vi.hoisted(() => ({ enqueueFromWorker: vi.fn() }));
vi.mock("@/worker/queue-client", () => queue);

const { dailyBriefing } = await import("@/worker/handlers/daily-briefing");

describe("the daily briefing", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    db.getBriefingNews.mockResolvedValue([{ brand_id: "b1", important: 2 }]);
    db.takeDigestLock.mockResolvedValue("d1");
    queue.enqueueFromWorker.mockResolvedValue("job");
  });

  it.each([
    ["automatic checks are off for everyone", []],
    ["nothing important changed", [{ brand_id: "b1", important: 0 }]],
  ])("costs nothing when %s", async (_, news) => {
    db.getBriefingNews.mockResolvedValue(news);
    await dailyBriefing();
    expect(db.takeDigestLock).not.toHaveBeenCalled();
    expect(queue.enqueueFromWorker).not.toHaveBeenCalled();
  });

  it("asks for one through the same job as the Generate button", async () => {
    await dailyBriefing();
    expect(queue.enqueueFromWorker).toHaveBeenCalledWith("generate_digest", { digestId: "d1" }, { singletonKey: "d1" });
  });

  it("writes one for each brand that has news, and one brand's failure does not cost the others theirs", async () => {
    db.getBriefingNews.mockResolvedValue([{ brand_id: "b1", important: 1 }, { brand_id: "b2", important: 0 }, { brand_id: "b3", important: 4 }]);
    db.takeDigestLock.mockImplementation(async (brandId: string) => `digest-${brandId}`);
    queue.enqueueFromWorker.mockRejectedValueOnce(new Error("down")).mockResolvedValue("job");
    await expect(dailyBriefing()).rejects.toThrow("down");
    expect(db.takeDigestLock.mock.calls).toEqual([["b1"], ["b3"]]);
    expect(queue.enqueueFromWorker).toHaveBeenLastCalledWith("generate_digest", { digestId: "digest-b3" }, { singletonKey: "digest-b3" });
    expect(db.writeDigestFailure).toHaveBeenCalledExactlyOnceWith("digest-b1", expect.any(String));
  });

  it("leaves a briefing already being written alone", async () => {
    db.takeDigestLock.mockResolvedValue(null);
    await dailyBriefing();
    expect(queue.enqueueFromWorker).not.toHaveBeenCalled();
  });

  it("releases the lock when the job cannot be added, so the retry can take it", async () => {
    queue.enqueueFromWorker.mockRejectedValue(new Error("down"));
    await expect(dailyBriefing()).rejects.toThrow("down");
    expect(db.writeDigestFailure).toHaveBeenCalledWith("d1", expect.any(String));
  });
});
