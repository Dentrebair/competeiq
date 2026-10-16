import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ enqueue: vi.fn() }));
vi.mock("@/lib/env", () => ({ requireEnv: () => "correct-secret" }));
vi.mock("@/lib/queue/intake", () => ({ enqueue: mocks.enqueue }));

const { POST } = await import("@/app/api/webhooks/apify/route");

function request(opts: { secret?: string | null; body?: unknown; raw?: string } = {}) {
  const headers = new Headers({ "content-type": "application/json" });
  if (opts.secret !== null) headers.set("x-webhook-secret", opts.secret ?? "correct-secret");
  return new Request("https://app.example/api/webhooks/apify", {
    method: "POST",
    headers,
    body: opts.raw ?? JSON.stringify(opts.body ?? { resource: { id: "run-1" } }),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  mocks.enqueue.mockResolvedValue("job-1");
});

describe("Apify webhook", () => {
  it("queues the run by id and nothing else", async () => {
    const response = await POST(request({ body: { resource: { id: "run-1", defaultDatasetId: "ignored", competitorId: "ignored" } } }));

    expect(response.status).toBe(202);
    expect(mocks.enqueue).toHaveBeenCalledWith("process_apify_run", { runId: "run-1" }, { singletonKey: "run-1" });
  });

  it("rejects a missing, wrong, or different-length secret without queuing anything", async () => {
    for (const secret of [null, "wrong-secret", "x", "correct-secret-but-longer"]) {
      const response = await POST(request({ secret }));
      expect(response.status, String(secret)).toBe(401);
    }
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("rejects a malformed body and a body with no run id", async () => {
    expect((await POST(request({ raw: "not json" }))).status).toBe(400);
    expect((await POST(request({ body: { resource: {} } }))).status).toBe(400);
    expect((await POST(request({ body: { resource: { id: 42 } } }))).status).toBe(400);
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it("answers 500 so Apify retries, without leaking the internal error", async () => {
    mocks.enqueue.mockRejectedValue(new Error("connection string with password=hunter2"));

    const response = await POST(request());

    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("hunter2");
  });
});
