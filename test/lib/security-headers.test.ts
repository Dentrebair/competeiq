import { describe, expect, it } from "vitest";

import { SECURITY_HEADERS, contentSecurityPolicy } from "@/lib/security-headers";

const rules = (policy: string) => Object.fromEntries(policy.split("; ").map((rule) => [rule.split(" ")[0], rule.split(" ").slice(1)]));

describe("what a page may load", () => {
  const live = rules(contentSecurityPolicy("abc", { supabaseUrl: "https://project.supabase.co" }));

  it("runs only scripts that carry this page view's code", () => {
    expect(live["script-src"]).toEqual(["'self'", "'nonce-abc'", "'strict-dynamic'"]);
  });

  it("talks to the app and to its own Supabase project, live updates included, and nowhere else", () => {
    expect(live["connect-src"]).toEqual(["'self'", "https://project.supabase.co", "wss://project.supabase.co"]);
  });

  it("cannot be shown inside another site, or send a form to one", () => {
    expect(live).toMatchObject({ "frame-ancestors": ["'none'"], "form-action": ["'self'"], "base-uri": ["'self'"], "object-src": ["'none'"] });
    expect(SECURITY_HEADERS).toContainEqual({ key: "X-Frame-Options", value: "DENY" });
  });

  it("loosens only while developing, and copes with an address that isn't one", () => {
    expect(rules(contentSecurityPolicy("abc", { dev: true }))["script-src"]).toContain("'unsafe-eval'");
    expect(rules(contentSecurityPolicy("abc", { supabaseUrl: "not an address" }))["connect-src"]).toEqual(["'self'"]);
  });
});
