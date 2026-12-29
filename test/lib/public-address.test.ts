import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup }));

const { isPrivateAddress, isPublicUrl } = await import("@/lib/public-address");
const { get } = await import("@/lib/store-reader");

const PUBLIC = [{ address: "23.227.38.65", family: 4 }];

beforeEach(() => {
  lookup.mockReset();
  lookup.mockResolvedValue(PUBLIC);
});
afterEach(() => vi.unstubAllGlobals());

describe("which addresses are private", () => {
  it.each(["127.0.0.1", "10.1.2.3", "172.20.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd12::1", "fe80::1", "::ffff:10.0.0.1", "not an ip"])("%s is", (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });
  it.each(["23.227.38.65", "8.8.8.8", "2606:4700::1111", "::ffff:8.8.8.8"])("%s is not", (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe("where the app will go", () => {
  it.each(["https://acme.example", "http://acme.example/products.json?limit=5", "https://8.8.8.8"])("goes to %s", async (url) => {
    expect(await isPublicUrl(url)).toBe(true);
  });

  it.each([
    "http://localhost", "https://localhost.", "http://127.1", "http://2130706433", "http://0x7f.0.0.1", "http://[::1]", "http://169.254.169.254/latest/meta-data",
    "https://worker.railway.internal", "https://printer.local", "https://acme.example:8080", "https://user:pass@acme.example", "ftp://acme.example", "nonsense",
  ])("refuses %s without looking anything up", async (url) => {
    expect(await isPublicUrl(url)).toBe(false);
    expect(lookup).not.toHaveBeenCalled();
  });

  it("refuses a public-looking name that leads somewhere private, even in part", async () => {
    lookup.mockResolvedValue([...PUBLIC, { address: "10.0.0.5", family: 4 }]);
    expect(await isPublicUrl("https://acme.example")).toBe(false);
  });

  it("refuses a name that does not exist, or takes too long", async () => {
    lookup.mockRejectedValueOnce(new Error("ENOTFOUND"));
    expect(await isPublicUrl("https://acme.example")).toBe(false);
    lookup.mockReturnValue(new Promise(() => {}));
    expect(await isPublicUrl("https://acme.example", AbortSignal.timeout(20))).toBe(false);
  });
});

describe("reading a page", () => {
  const redirect = (to: string) => new Response(null, { status: 301, headers: { location: to } });

  it("follows a store to its real address", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(redirect("/home")).mockResolvedValueOnce(new Response("hello", { headers: { "content-type": "text/html" } }));
    vi.stubGlobal("fetch", fetchMock);
    expect(await get("https://acme.example/")).toMatchObject({ ok: true, status: 200, body: "hello", finalUrl: "https://acme.example/home" });
    expect(fetchMock.mock.calls[0][1]).toMatchObject({ redirect: "manual" });
  });

  it("does not follow one into a private network", async () => {
    const fetchMock = vi.fn().mockResolvedValue(redirect("http://169.254.169.254/latest/meta-data"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await get("https://acme.example/")).toMatchObject({ ok: false, status: 0, body: "" });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("gives up on a page that keeps redirecting", async () => {
    const fetchMock = vi.fn(async () => redirect("https://acme.example/again"));
    vi.stubGlobal("fetch", fetchMock);
    expect(await get("https://acme.example/")).toMatchObject({ ok: false, status: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(6);
  });
});
