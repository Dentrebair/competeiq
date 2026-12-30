import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const user = vi.hoisted(() => ({ current: null as { id: string } | null, refreshes: false }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, { cookies }: { cookies: { setAll: (all: object[]) => void } }) => ({
    auth: {
      getUser: async () => {
        if (user.refreshes) cookies.setAll([{ name: "session", value: "renewed", options: { path: "/" } }]);
        return { data: { user: user.current } };
      },
    },
  }),
}));

const { proxy } = await import("@/proxy");
const visit = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`https://app.example${path}`, { headers }));
/** What the page itself is given, which Next passes on as headers of its own. */
const given = (response: Response, name: string) => response.headers.get(`x-middleware-request-${name}`);

beforeEach(() => {
  user.current = { id: "u1" };
  user.refreshes = false;
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
});

describe("signing in", () => {
  it("remembers the whole address, so a link in an email still opens its alert", async () => {
    user.current = null;
    const to = new URL((await visit("/alerts?alert=5&channel=email")).headers.get("location")!);
    expect(to.pathname).toBe("/login");
    expect(to.searchParams.get("next")).toBe("/alerts?alert=5&channel=email");
  });

  it("is not needed for the page that links in messages open", async () => {
    user.current = null;
    expect((await visit("/go")).headers.get("location")).toBeNull();
    expect((await visit("/google")).headers.get("location")).toContain("/login");
  });
});

describe("the one-time code", () => {
  it("is new for every view, and the page gets the same one the browser is told", async () => {
    const [first, second] = [await visit("/"), await visit("/")];
    const code = given(first, "x-nonce")!;
    expect(code.length).toBeGreaterThan(20);
    expect(first.headers.get("content-security-policy")).toContain(`'nonce-${code}'`);
    expect(given(first, "content-security-policy")).toBe(first.headers.get("content-security-policy"));
    expect(given(second, "x-nonce")).not.toBe(code);
  });

  it("cannot be chosen by the visitor", async () => {
    const response = await visit("/", { "x-nonce": "mine", "content-security-policy": "script-src *" });
    expect(given(response, "x-nonce")).not.toBe("mine");
    expect(given(response, "content-security-policy")).not.toContain("script-src *");
  });

  it("survives a session being renewed, and so does the session", async () => {
    user.refreshes = true;
    const response = await visit("/");
    expect(response.headers.get("content-security-policy")).toContain("'nonce-");
    expect(response.headers.get("set-cookie")).toContain("session=renewed");
    expect(given(response, "cookie")).toContain("session=renewed");
  });
});
