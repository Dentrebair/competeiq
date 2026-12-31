import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** `current` is who the token names, and `ended` a login that was ended elsewhere, which only Supabase knows. */
const user = vi.hoisted(() => ({ current: null as { id: string } | null, refreshes: false, ended: false, asked: 0 }));
vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, { cookies }: { cookies: { setAll: (all: object[]) => void } }) => {
    const renew = () => user.refreshes && cookies.setAll([{ name: "session", value: "renewed", options: { path: "/" } }]);
    return {
      auth: {
        getClaims: async () => {
          renew();
          return { data: user.current ? { claims: { sub: user.current.id } } : null };
        },
        getUser: async () => {
          renew();
          user.asked += 1;
          return { data: { user: user.ended ? null : user.current } };
        },
      },
    };
  },
}));

const { proxy } = await import("@/proxy");
const visit = (path: string, headers: Record<string, string> = {}) => proxy(new NextRequest(`https://app.example${path}`, { headers }));
/** What the page itself is given, which Next passes on as headers of its own. */
const given = (response: Response, name: string) => response.headers.get(`x-middleware-request-${name}`);

beforeEach(() => {
  user.current = { id: "u1" };
  user.refreshes = false;
  user.ended = false;
  user.asked = 0;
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

describe("the front door", () => {
  const shown = (response: Response) => response.headers.get("x-middleware-rewrite");

  it("is the homepage for a visitor, at the same address", async () => {
    user.current = null;
    const response = await visit("/?utm_source=newsletter");
    expect(new URL(shown(response)!).pathname).toBe("/welcome");
    expect(response.headers.get("location")).toBeNull();
    // It gets the one-time code like any other page.
    expect(response.headers.get("content-security-policy")).toContain(`'nonce-${given(response, "x-nonce")}'`);
  });

  it("is the Overview for an owner", async () => {
    const response = await visit("/");
    expect(shown(response)).toBeNull();
    expect(response.headers.get("location")).toBeNull();
  });

  it("still clears a login that ran out", async () => {
    user.current = null;
    user.refreshes = true;
    expect((await visit("/")).headers.get("set-cookie")).toContain("session=renewed");
  });

  it("opens nothing else without a login", async () => {
    user.current = null;
    expect((await visit("/welcome")).headers.get("location")).toBeNull();
    for (const path of ["/alerts", "/account", "/welcomes"]) expect((await visit(path)).headers.get("location"), path).toContain("/login");
  });
});

describe("the check before every page", () => {
  it("reads the token here instead of asking Supabase each time", async () => {
    expect((await visit("/competitors")).headers.get("location")).toBeNull();
    expect(user.asked).toBe(0);
  });

  it("sends somebody signed in away from the login page", async () => {
    expect(new URL((await visit("/login")).headers.get("location")!).pathname).toBe("/");
  });

  it("lets a login that was ended elsewhere stay on the login page, instead of bouncing for ever", async () => {
    user.ended = true;
    expect((await visit("/login")).headers.get("location")).toBeNull();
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
