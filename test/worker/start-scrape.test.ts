import type { Job } from "pg-boss";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { MonitoringScope } from "@/lib/monitoring-scope";
import type { JobData } from "@/lib/queue/jobs";

/**
 * start_scrape against a mocked Apify API and the database — no network, no
 * Postgres. A lost completion webhook is caught by the independent
 * stale-run sweep, not by anything start_scrape itself schedules, so this
 * file has no queue-client mock to set up.
 */

const db = vi.hoisted(() => ({
  getScrapeTarget: vi.fn(),
  getTrackedProducts: vi.fn(),
  recordScrapeRun: vi.fn(),
  updateScrapeRunStatus: vi.fn(),
  recordRunError: vi.fn(),
  upsertCompetitorCompat: vi.fn(),
}));
vi.mock("@/worker/db", () => db);

const follow = vi.hoisted(() => ({ followRun: vi.fn(async () => {}) }));
vi.mock("@/worker/follow-run", () => follow);

const compat = vi.hoisted(() => ({ checkShopifyCompat: vi.fn() }));
vi.mock("@/lib/store-compat", () => compat);

const { startScrape, isPublicWebhookUrl } = await import("@/worker/handlers/start-scrape");

const COMPETITOR = {
  id: "comp-1",
  name: "Acme Co",
  url: "https://acme.example",
  scope: { mode: "count", limit: 25 } as MonitoringScope,
  scopeVersion: 3,
  autoCheck: false,
};
/** What a first check of COMPETITOR records on its run. */
const PICK = { mode: "count", version: 3, chosen: 25, handles: [], read_by: "catalogue", read_limit: 25 };

function jobFor(competitorId: string): Job<JobData["start_scrape"]>[] {
  return [{ data: { competitorId, trigger: "manual" } } as Job<JobData["start_scrape"]>];
}

function mockApifyRunStart(opts: { ok?: boolean; runId?: string } = {}) {
  const { ok = true, runId = "run-new" } = opts;
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toContain("/actors/dsYHmuqeHvtR7NYxx/runs?webhooks=");
    expect(init?.method).toBe("POST");
    if (!ok) return new Response("boom", { status: 500, statusText: "Internal Error" });
    return new Response(JSON.stringify({ data: { id: runId } }), { status: 201 });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.clearAllMocks();
  process.env.APIFY_API_TOKEN = "test-token";
  process.env.APP_URL = "https://app.example";
  process.env.APIFY_WEBHOOK_SECRET = "test-secret";
  db.getScrapeTarget.mockResolvedValue(COMPETITOR);
  db.getTrackedProducts.mockResolvedValue([]);
  db.recordScrapeRun.mockResolvedValue(undefined);
  db.updateScrapeRunStatus.mockResolvedValue(undefined);
  db.recordRunError.mockResolvedValue(undefined);
  db.upsertCompetitorCompat.mockResolvedValue(undefined);
  compat.checkShopifyCompat.mockResolvedValue({
    status: "ok",
    reasons: [],
    evidence: null,
    checkedAt: "2026-10-16T00:00:00.000Z",
  });
});

describe("a scheduled check", () => {
  const scheduled = [{ data: { competitorId: "comp-1" } } as Job<JobData["start_scrape"]>];

  it("spends nothing and shows no failure while automatic checks are off", async () => {
    const fetchMock = mockApifyRunStart();
    await startScrape(scheduled);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(compat.checkShopifyCompat).not.toHaveBeenCalled();
    expect(db.recordScrapeRun).not.toHaveBeenCalled();
    expect(db.recordRunError).not.toHaveBeenCalled();
  });

  it("runs once the owner has switched them on", async () => {
    db.getScrapeTarget.mockResolvedValue({ ...COMPETITOR, autoCheck: true });
    const fetchMock = mockApifyRunStart();
    await startScrape(scheduled);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("startScrape", () => {
  it("starts the Actor with the competitor's URL and records the run", async () => {
    const fetchMock = mockApifyRunStart({ runId: "run-abc" });

    await startScrape(jobFor("comp-1"));

    const [, init] = fetchMock.mock.calls[0];
    const body = JSON.parse(init!.body as string);
    expect(body).toEqual({
      domains: ["https://acme.example"],
      maxProducts: 25,
      proxyConfiguration: { useApifyProxy: true, apifyProxyGroups: ["RESIDENTIAL"] },
    });

    expect(db.recordScrapeRun).toHaveBeenCalledWith("run-abc", "comp-1", undefined, undefined, PICK);
  });

  it("passes a Run Now signal selection through to recordScrapeRun", async () => {
    mockApifyRunStart({ runId: "run-def" });

    await startScrape([
      {
        data: { competitorId: "comp-1", signalTypes: ["sku_price_change", "promo_discount"], trigger: "manual" },
      } as Job<JobData["start_scrape"]>,
    ]);

    expect(db.recordScrapeRun).toHaveBeenCalledWith(
      "run-def",
      "comp-1",
      ["sku_price_change", "promo_discount"],
      undefined,
      PICK,
    );
  });

  it("passes the job's pg-boss retry count through to recordScrapeRun", async () => {
    mockApifyRunStart({ runId: "run-ghi" });

    await startScrape([
      { data: { competitorId: "comp-1", trigger: "manual" }, retryCount: 2 } as unknown as Job<JobData["start_scrape"]>,
    ]);

    expect(db.recordScrapeRun).toHaveBeenCalledWith("run-ghi", "comp-1", undefined, 2, PICK);
  });

  it("sends the webhook secret only in the headers template, never the URL", async () => {
    const fetchMock = mockApifyRunStart();

    await startScrape(jobFor("comp-1"));

    const [url] = fetchMock.mock.calls[0];
    expect(url).not.toContain("test-secret");

    const webhooksParam = new URL(url as string).searchParams.get("webhooks")!;
    const webhooks = JSON.parse(Buffer.from(webhooksParam, "base64").toString("utf8"));
    expect(webhooks).toEqual([
      {
        eventTypes: ["ACTOR.RUN.SUCCEEDED"],
        requestUrl: "https://app.example/api/webhooks/apify",
        payloadTemplate: '{"resource":{{resource}}}',
        headersTemplate: JSON.stringify({ "x-webhook-secret": "test-secret" }),
      },
    ]);
  });

  it("does not watch the run itself when a webhook will announce it", async () => {
    mockApifyRunStart({ runId: "run-hooked" });
    await startScrape(jobFor("comp-1"));
    expect(follow.followRun).not.toHaveBeenCalled();
  });

  it("strips a trailing slash from APP_URL rather than double-slashing the webhook path", async () => {
    process.env.APP_URL = "https://app.example/";
    const fetchMock = mockApifyRunStart();

    await startScrape(jobFor("comp-1"));

    const webhooksParam = new URL(fetchMock.mock.calls[0][0] as string).searchParams.get("webhooks")!;
    const webhooks = JSON.parse(Buffer.from(webhooksParam, "base64").toString("utf8"));
    expect(webhooks[0].requestUrl).toBe("https://app.example/api/webhooks/apify");
  });

  it("throws when the competitor cannot be found or is inactive", async () => {
    db.getScrapeTarget.mockResolvedValue(null);

    await expect(startScrape(jobFor("missing"))).rejects.toThrow(/No active competitor/);
    expect(db.recordScrapeRun.mock.calls.every(([id]) => String(id).startsWith("blocked:"))).toBe(true);
  });

  it("throws and never records a run when Apify rejects the start request", async () => {
    mockApifyRunStart({ ok: false });

    await expect(startScrape(jobFor("comp-1"))).rejects.toThrow(/Failed to start Apify run/);
    // Only the failure is recorded (under a "blocked:" id), never a run that did not start.
    expect(db.recordScrapeRun.mock.calls.every(([id]) => String(id).startsWith("blocked:"))).toBe(true);
  });

  describe("reads only what the owner chose", () => {
    const inputFor = async (scope: MonitoringScope, tracked: string[] = []) => {
      db.getScrapeTarget.mockResolvedValue({ ...COMPETITOR, scope });
      db.getTrackedProducts.mockResolvedValue(tracked.map((product_handle) => ({ product_handle })));
      const fetchMock = mockApifyRunStart();
      await startScrape(jobFor("comp-1"));
      const { domains, maxProducts, storeKeywords } = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
      return { domains, maxProducts, ...(storeKeywords ? { storeKeywords } : {}) };
    };

    it("asks for the products picked by the current choice, not an earlier one", async () => {
      await inputFor({ mode: "count", limit: 1 });
      expect(db.getTrackedProducts).toHaveBeenCalledWith("comp-1", 3);
    });

    it("reads one product when one was chosen", async () => {
      expect(await inputFor({ mode: "count", limit: 1 })).toEqual({ domains: ["https://acme.example"], maxProducts: 1 });
    });

    it("re-reads the same products by name after the first check", async () => {
      expect(await inputFor({ mode: "count", limit: 5 }, ["tee", "mug"])).toEqual({
        domains: ["https://acme.example"],
        storeKeywords: ["tee", "mug"],
        maxProducts: 27,
      });
    });

    it("reads only the linked products when specific ones were chosen", async () => {
      expect(await inputFor({ mode: "specific", handles: ["tee"] })).toEqual({
        domains: ["https://acme.example"],
        storeKeywords: ["tee"],
        maxProducts: 26,
      });
    });

    it("never asks for an unlimited read, even for the whole store", async () => {
      expect(await inputFor({ mode: "whole_store" }, ["tee"])).toEqual({ domains: ["https://acme.example"], maxProducts: 500 });
    });
  });

  describe("pre-check", () => {
    it("checks the store's origin and records the verdict before starting a run", async () => {
      db.getScrapeTarget.mockResolvedValue({ ...COMPETITOR, url: "https://acme.example/collections/all" });
      mockApifyRunStart();

      await startScrape(jobFor("comp-1"));

      expect(compat.checkShopifyCompat).toHaveBeenCalledWith("https://acme.example");
      expect(db.upsertCompetitorCompat).toHaveBeenCalledWith(
        "comp-1",
        expect.objectContaining({ status: "ok" }),
      );
    });

    it("refuses a blocked store without spending an Apify run, and leaves a visible failed row", async () => {
      compat.checkShopifyCompat.mockResolvedValue({
        status: "blocked",
        reasons: ["The store is password-protected, so its catalogue is not public."],
        evidence: null,
        checkedAt: "2026-10-16T00:00:00.000Z",
      });
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);

      await startScrape(jobFor("comp-1"));

      expect(fetchMock).not.toHaveBeenCalled();
      const [runId] = db.recordScrapeRun.mock.calls[0];
      expect(runId).toMatch(/^blocked:/);
      expect(db.updateScrapeRunStatus).toHaveBeenCalledWith(runId, "failed", expect.stringMatching(/password-protected/));
      expect(db.recordRunError).toHaveBeenCalledWith("comp-1", expect.stringMatching(/password-protected/));
    });

    it("still starts the run on a warning, since Apify uses a different network", async () => {
      compat.checkShopifyCompat.mockResolvedValue({
        status: "warning",
        reasons: ["The store appears bot-protected from our network."],
        evidence: null,
        checkedAt: "2026-10-16T00:00:00.000Z",
      });
      const fetchMock = mockApifyRunStart({ runId: "run-warn" });

      await startScrape(jobFor("comp-1"));

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(db.recordScrapeRun).toHaveBeenCalledWith("run-warn", "comp-1", undefined, undefined, PICK);
      expect(db.upsertCompetitorCompat).toHaveBeenCalledWith("comp-1", expect.objectContaining({ status: "warning" }));
    });

    it("does not let a failing check stop a scrape", async () => {
      compat.checkShopifyCompat.mockRejectedValue(new Error("network down"));
      const fetchMock = mockApifyRunStart({ runId: "run-after-check-failure" });

      await startScrape(jobFor("comp-1"));

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(db.recordScrapeRun).toHaveBeenCalledWith("run-after-check-failure", "comp-1", undefined, undefined, PICK);
    });

    it("does not let failing to record the verdict stop a scrape", async () => {
      db.upsertCompetitorCompat.mockRejectedValue(new Error("db down"));
      const fetchMock = mockApifyRunStart();

      await startScrape(jobFor("comp-1"));

      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });
});

describe("webhook address", () => {
  it.each([
    ["https://app.example", true],
    ["https://abc123.ngrok.app", true],
    ["http://localhost:3000", false],
    ["http://127.0.0.1:3000", false],
    ["http://192.168.1.5:3000", false],
    ["http://10.0.0.2", false],
    ["http://172.20.1.1", false],
    ["not a url", false],
  ])("%s -> public: %s", (url, expected) => {
    expect(isPublicWebhookUrl(url)).toBe(expected);
  });

  it("starts the run without a webhook when APP_URL is local, leaving it to the sweep", async () => {
    process.env.APP_URL = "http://localhost:3000";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ data: { id: "run-local" } }), { status: 201 }));
    vi.stubGlobal("fetch", fetchMock);

    await startScrape(jobFor("comp-1"));

    const url = (fetchMock.mock.calls[0] as unknown as [string])[0];
    expect(url).not.toContain("webhooks=");
    expect(url).toContain("timeout=300");
    expect(follow.followRun).toHaveBeenCalledWith("run-local");
    expect(db.recordScrapeRun).toHaveBeenCalledWith("run-local", "comp-1", undefined, undefined, PICK);
  });

  it("puts Apify's own explanation in the error when it refuses a run", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({ error: { message: "Input is not valid" } }), { status: 400, statusText: "Bad Request" })),
    );
    await expect(startScrape(jobFor("comp-1"))).rejects.toThrow(/400 Bad Request — Input is not valid/);
  });
});

describe("a start that fails", () => {
  it("is recorded as a failed run with a plain message, so the card shows it, and still throws for the retry", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: { message: "bad input" } }), { status: 400, statusText: "Bad Request" })));

    await expect(startScrape(jobFor("comp-1"))).rejects.toThrow(/400/);

    const [runId, competitorId] = db.recordScrapeRun.mock.calls[0];
    expect(runId).toMatch(/^blocked:/);
    expect(competitorId).toBe("comp-1");
    expect(db.updateScrapeRunStatus).toHaveBeenCalledWith(runId, "failed", "Apify refused the run: bad input");
    expect(db.recordRunError).toHaveBeenCalledWith("comp-1", "Apify refused the run: bad input");
  });

  it("still throws the original error if recording the failure also fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("x", { status: 500, statusText: "Err" })));
    db.recordScrapeRun.mockRejectedValue(new Error("db down"));
    await expect(startScrape(jobFor("comp-1"))).rejects.toThrow(/500/);
  });
});

describe("stock counts", () => {
  it("uses the scraper that counts stock only for a brand that has them switched on", async () => {
    db.getScrapeTarget.mockResolvedValue({ ...COMPETITOR, stockCounts: true });
    const fetchMock = vi.fn(async (...sent: [string, RequestInit]) => (void sent, new Response(JSON.stringify({ data: { id: "run-stock" } }), { status: 201 })));
    vi.stubGlobal("fetch", fetchMock);
    await startScrape(jobFor("comp-1"));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toContain("/actors/autofacts~shopify/runs?");
    expect(JSON.parse(init.body as string)).toMatchObject({ grabRealInventory: true });
    expect(db.recordScrapeRun).toHaveBeenCalledWith("run-stock", "comp-1", undefined, undefined, PICK);
  });
});
