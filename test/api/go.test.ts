import { beforeEach, describe, expect, it, vi } from "vitest";

const queue = vi.hoisted(() => ({ enqueue: vi.fn() }));
vi.mock("@/lib/queue/intake", () => queue);

const { POST } = await import("@/app/api/go/route");
const { linkToken } = await import("@/lib/notify/links");

const SECRET = "a-test-secret-that-is-long-enough-to-use";
const about = { brandId: "brand-1", alertId: 5, source: "email" } as const;
const open = linkToken({ ...about, act: "open", what: "rival_link", href: "https://rival.example/products/a" }, SECRET);
const ask = linkToken({ ...about, act: "answer", ask: "how", title: "Rival: Dark Roast sold out" }, SECRET);

async function post(body: unknown) {
  const response = await POST(new Request("https://app.example/api/go", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));
  return { status: response.status, cache: response.headers.get("cache-control"), body: await response.json() };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("LINK_SIGNING_SECRET", SECRET);
  vi.spyOn(console, "error").mockImplementation(() => {});
  queue.enqueue.mockResolvedValue("job");
});

describe("a link to open", () => {
  it("goes to the address that was signed and notes it for the signed brand, whatever the request says", async () => {
    expect(await post({ token: open, href: "https://evil.example", brandId: "brand-2" })).toEqual({ status: 200, cache: "no-store", body: { href: "https://rival.example/products/a" } });
    expect(queue.enqueue).toHaveBeenCalledWith("record_action", { ...about, action: "rival_link" }, { singletonKey: "brand-1:5:rival_link", singletonSeconds: 5 });
  });

  it("still opens when it could not be noted", async () => {
    queue.enqueue.mockRejectedValue(new Error("queue down"));
    expect((await post({ token: open })).body).toEqual({ href: "https://rival.example/products/a" });
  });
});

describe("a link to the calculator", () => {
  it("fills in their sale and counts as using the alert", async () => {
    const token = linkToken({ ...about, act: "calculate", start: { rival: "Rival", cut: 20 } }, SECRET);
    expect(await post({ token })).toEqual({ status: 200, cache: "no-store", body: { start: { rival: "Rival", cut: 20 } } });
    expect(queue.enqueue).toHaveBeenCalledWith("record_action", { ...about, action: "open_calculator" }, { singletonKey: "brand-1:5:open_calculator", singletonSeconds: 5 });
  });
});

describe("a link that asks", () => {
  it("records nothing by being opened, because mail services open links by themselves", async () => {
    expect((await post({ token: ask })).body).toEqual({ ask: "how", title: "Rival: Dark Roast sold out" });
    expect(queue.enqueue).not.toHaveBeenCalled();
  });

  it("records an answer to its own question, and refuses any other", async () => {
    expect((await post({ token: ask, answer: "no_time" })).status).toBe(200);
    expect(queue.enqueue).toHaveBeenCalledWith("record_action", { ...about, answer: "no_time" }, expect.objectContaining({ singletonKey: "brand-1:5:no_time" }));
    expect((await post({ token: ask, answer: "drove_results" })).status).toBe(400);
  });

  it("says so when the answer could not be saved", async () => {
    queue.enqueue.mockRejectedValue(new Error("queue down"));
    expect(await post({ token: ask, answer: "acted_on" })).toMatchObject({ status: 503, body: { error: expect.stringContaining("Couldn't save") } });
  });
});

it.each([
  ["a changed link", { token: `${open.slice(0, -2)}xx` }, 410],
  ["one signed with another key", { token: linkToken({ ...about, act: "open", what: "ad_link", href: "https://a.example" }, "another-secret-that-is-also-long-enough") }, 410],
  ["one that has run out", { token: linkToken({ ...about, act: "open", what: "ad_link", href: "https://a.example" }, SECRET, Date.now() - 31 * 86_400_000) }, 410],
  ["no link", {}, 410],
  ["nonsense", "not json", 400],
  ["null", null, 400],
  ["far too much", "x".repeat(7000), 400],
])("refuses %s", async (_what, body, status) => {
  expect((await post(body)).status).toBe(status);
  expect(queue.enqueue).not.toHaveBeenCalled();
});

it("trusts nothing until the key is set, even a link signed with an empty one", async () => {
  vi.stubEnv("LINK_SIGNING_SECRET", "");
  expect((await post({ token: linkToken({ ...about, act: "open", what: "ad_link", href: "https://a.example" }, "") })).status).toBe(503);
});
