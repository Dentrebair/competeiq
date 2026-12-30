import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getBriefJob: vi.fn(), finishBrief: vi.fn(), saveBriefRun: vi.fn(), getLatestAds: vi.fn(), getBrandProfile: vi.fn(),
  runToEnd: vi.fn(), gemini: vi.fn(), configured: { current: true }, savePaidLookup: vi.fn(), saveAiUse: vi.fn(),
  recordAction: vi.fn(), recordAnswer: vi.fn(),
}));
vi.mock("@/worker/db", () => ({ getBrandProfile: mocks.getBrandProfile }));
vi.mock("@/worker/db/ads", () => ({ getLatestAds: mocks.getLatestAds }));
vi.mock("@/worker/db/reviews", () => ({ getBriefJob: mocks.getBriefJob, finishBrief: mocks.finishBrief, saveBriefRun: mocks.saveBriefRun }));
vi.mock("@/worker/db/messages", () => ({ recordAction: mocks.recordAction, recordAnswer: mocks.recordAnswer }));
vi.mock("@/worker/apify", () => ({ runToEnd: mocks.runToEnd }));
vi.mock("@/worker/spend", () => ({ savePaidLookup: mocks.savePaidLookup, saveAiUse: mocks.saveAiUse }));
vi.mock("@/lib/gemini", async (original) => ({ ...(await original<object>()), isGeminiConfigured: () => mocks.configured.current, geminiJsonWithUsage: mocks.gemini }));

const { buildReviewBrief } = await import("@/worker/handlers/build-review-brief");
const { recordAction } = await import("@/worker/handlers/record-action");
const { GeminiError } = await import("@/lib/gemini");

const job = <T,>(data: T) => [{ data }] as never;
const rows = (count: number) => Array.from({ length: count }, (_, i) => ({ reviewId: `r${i}`, rating: 1, body: "The bag arrived torn." }));
const ran = (count: number, status = "SUCCEEDED") => mocks.runToEnd.mockImplementation(async (_actor, _input, { onStart }) => {
  await onStart("run-1");
  return { run: { id: "run-1", status, usageTotalUsd: 0.05 }, items: rows(count) };
});
const usage = { input: 10, output: 5 };
const build = async () => {
  await buildReviewBrief(job({ briefId: "brief-1" }));
  return mocks.finishBrief.mock.calls[0]?.[1];
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.configured.current = true;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  mocks.getBriefJob.mockResolvedValue({ id: "brief-1", brand_id: "b1", competitor_id: "c1", competitor_name: "Rival", url: "https://rival.example" });
  mocks.getBrandProfile.mockResolvedValue(null);
  mocks.getLatestAds.mockResolvedValue([{ hook: "Wake up better" }, { hook: null }]);
  mocks.gemini.mockResolvedValue({ data: { themes: [{ title: "Torn bags", reviews: [1, 2], quotes: [{ review: 1, text: "arrived torn" }], angle: "" }] }, usage, model: "gemini-3.8-flash" });
  ran(6);
});

describe("a review brief", () => {
  it("reads only unhappy reviews, capped in number and price, and is written down before it is read", async () => {
    expect(await build()).toEqual({ brief: expect.objectContaining({ reviews_read: 6, hooks: ["Wake up better"], themes: [expect.objectContaining({ title: "Torn bags", mentions: 2 })] }) });
    const [actor, input, limits] = mocks.runToEnd.mock.calls[0];
    expect(actor).toBe("jvon~shopify-reviews-scraper");
    expect(input).toMatchObject({ storeUrl: "https://rival.example", maxReviews: 50, minRating: 1, maxRating: 3 });
    expect(limits.maxUsd).toBeLessThanOrEqual(0.06);
    expect(mocks.saveBriefRun).toHaveBeenCalledWith("brief-1", "run-1");
    expect(mocks.savePaidLookup).toHaveBeenCalledWith("b1", "reviews", "run-1", 0.05);
    expect(mocks.saveAiUse).toHaveBeenCalledTimes(1);
  });

  it("does not run twice", async () => {
    mocks.getBriefJob.mockResolvedValue(null);
    expect(await build()).toBeUndefined();
    expect(mocks.runToEnd).not.toHaveBeenCalled();
  });

  it("does not pay for reviews it could not sort", async () => {
    mocks.configured.current = false;
    expect(await build()).toEqual({ error: expect.stringContaining("AI isn't set up") });
    expect(mocks.runToEnd).not.toHaveBeenCalled();
  });

  it.each([["none, without claiming there are none", 0, /No 1 to 3 star reviews could be read. They may have none/], ["too few to mean anything", 4, /Only 4 unhappy reviews/]])("says so when it reads %s", async (_what, count, message) => {
    ran(count);
    expect((await build()).error).toMatch(message);
    expect(mocks.gemini).not.toHaveBeenCalled();
  });

  it("records what a failed run and a failed reply cost, and keeps the details out of what the owner reads", async () => {
    ran(0, "FAILED");
    expect((await build()).error).toContain("couldn't be read this time");
    expect(mocks.savePaidLookup).toHaveBeenCalledTimes(1);
    vi.clearAllMocks();
    ran(6);
    mocks.gemini.mockRejectedValue(Object.assign(new GeminiError("HTTP 500 at internal-host"), { usage }));
    expect(await build()).toEqual({ error: "The brief couldn't be written. Try again later." });
    expect(mocks.saveAiUse).toHaveBeenCalledTimes(1);
  });
});

describe("what an owner did from a message", () => {
  it("is saved as an action or an answer, for the brand in the signed link", async () => {
    await recordAction(job({ brandId: "b1", alertId: 5, source: "slack", action: "ad_link" }));
    expect(mocks.recordAction).toHaveBeenCalledWith("b1", 5, "ad_link", "slack");
    await recordAction(job({ brandId: "b1", alertId: 5, source: "email", answer: "no_time" }));
    expect(mocks.recordAnswer).toHaveBeenCalledWith("b1", 5, "no_time");
  });
});
