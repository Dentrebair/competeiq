import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ claimAdCheck: vi.fn(), saveAdCheck: vi.fn() }));
vi.mock("@/worker/db/ads", () => db);
const spend = vi.hoisted(() => ({ savePaidLookup: vi.fn() }));
vi.mock("@/worker/spend", () => spend);
const home = vi.hoisted(() => ({ body: "" }));
vi.mock("@/lib/polite-get", () => ({ politeGet: async () => ({ ok: true, status: 200, contentType: "text/html", body: home.body, finalUrl: "x" }) }));
vi.spyOn(console, "log").mockImplementation(() => {});
vi.spyOn(console, "error").mockImplementation(() => {});

const { lookAtAds } = await import("@/worker/meta-ads");

const RIVAL = { id: "c1", brandId: "b1", domain: "rival.example", url: "https://rival.example", facebookPage: null as string | null };
const row = (n: number) => ({ adArchiveId: String(10_000 + n), isActive: true, snapshot: { body: { text: "Buy it now." }, linkUrl: "https://rival.example/products/a" } });

/** Apify, answering each request in turn. */
let requests: { url: string; init?: RequestInit }[];
function apify({ status = "SUCCEEDED", items = [] as unknown[], startStatus = 201 } = {}) {
  requests = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    requests.push({ url, init });
    if (url.includes("/actors/")) return Response.json({ data: { id: "run-1", status: "RUNNING", defaultDatasetId: "d1" } }, { status: startStatus });
    if (url.includes("/datasets/")) return Response.json(items);
    return Response.json({ data: { id: "run-1", status, defaultDatasetId: "d1", usageTotalUsd: 0.17 } });
  }));
}
const started = () => JSON.parse(String(requests[0].init!.body));

beforeEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.stubEnv("APIFY_API_TOKEN", "secret-token");
  home.body = "";
  db.claimAdCheck.mockResolvedValue({ outcome: "claimed", id: "k1" });
  apify({ items: [row(1)] });
});

describe("a paid look at Meta's Ad Library", () => {
  it("is capped in price and time, keeps the token out of the address, and is written down with its cost", async () => {
    expect(await lookAtAds({ ...RIVAL, facebookPage: "https://www.facebook.com/rival" })).toMatchObject({ ok: true, complete: true, searched: false });
    const { url, init } = requests[0];
    expect(url).toContain("/actors/apify~facebook-ads-scraper/runs?timeout=90&maxTotalChargeUsd=0.2");
    expect(requests.map((r) => r.url).join()).not.toContain("secret-token");
    expect((init!.headers as Record<string, string>).Authorization).toBe("Bearer secret-token");
    expect(started()).toEqual({ startUrls: [{ url: "https://www.facebook.com/rival" }], resultsLimit: 30, activeStatus: "active" });
    expect(spend.savePaidLookup).toHaveBeenCalledExactlyOnceWith("b1", "meta_ads", "run-1", 0.17);
    expect(db.saveAdCheck).toHaveBeenCalledExactlyOnceWith("k1", expect.objectContaining({ status: "done", run_id: "run-1" }));
  });

  it("finds the page on their own site, and searches when there is none", async () => {
    home.body = `<a href="https://facebook.com/rivalco">f</a>`;
    await lookAtAds(RIVAL);
    expect(started().startUrls).toEqual([{ url: "https://www.facebook.com/rivalco" }]);
    home.body = "";
    apify({ items: [row(1)] });
    expect(await lookAtAds(RIVAL)).toMatchObject({ ok: true, searched: true });
    expect(started().startUrls[0].url).toContain("facebook.com/ads/library/?");
  });

  it.each([
    ["switched off", { outcome: "off" }, { ok: false, reason: "off" }],
    ["used up", { outcome: "limit" }, { ok: false, reason: "limit" }],
    ["already done today", { outcome: "saved", saved: { status: "done", reason: null, page_url: "p", ads: [], complete: true } }, { ok: true, ads: [], complete: true, searched: false }],
    ["still running for another check", { outcome: "saved", saved: { status: "running", reason: null, page_url: null, ads: [], complete: false } }, { ok: false, reason: "failed" }],
  ])("costs nothing when %s", async (_name, claim, expected) => {
    db.claimAdCheck.mockResolvedValue(claim);
    expect(await lookAtAds(RIVAL)).toEqual(expected);
    expect(requests).toEqual([]);
  });

  it("knows when there may be more ads than it read", async () => {
    apify({ items: Array.from({ length: 30 }, (_, i) => row(i)) });
    expect(await lookAtAds(RIVAL)).toMatchObject({ ok: true, complete: false });
    vi.stubEnv("META_ADS_ACTOR", "apidojo/facebook-ads-scraper");
    apify({ items: Array.from({ length: 10 }, (_, i) => row(i)) });
    expect(await lookAtAds(RIVAL)).toMatchObject({ ok: true, complete: false });
    expect(requests[0].url).toContain("/actors/apidojo~facebook-ads-scraper/");
  });

  it.each([
    ["the run failed", { status: "FAILED" }],
    ["the credit ran out", { startStatus: 402 }],
    ["nothing it returned could be read", { items: [{ error: "blocked" }] }],
  ])("does not know, and pays only once, when %s", async (_name, answer) => {
    apify(answer);
    expect(await lookAtAds(RIVAL)).toEqual({ ok: false, reason: "failed" });
    expect(db.saveAdCheck).toHaveBeenCalledExactlyOnceWith("k1", expect.objectContaining({ status: "failed" }));
  });

  it("never throws, whatever breaks", async () => {
    db.claimAdCheck.mockRejectedValue(new Error("database down"));
    expect(await lookAtAds(RIVAL)).toEqual({ ok: false, reason: "failed" });
  });
});
