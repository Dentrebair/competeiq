import { afterEach, describe, expect, it, vi } from "vitest";

import { renderEmail } from "@/lib/notify/email";
import { linkSecret, linkToken, readLinkToken, type LinkClaim } from "@/lib/notify/links";
import { webAddress } from "@/lib/web-address";
import { alertMessage, checkInMessage, testMessage, weeklyMessage, type MessageContext } from "@/lib/notify/messages";
import { renderSlack } from "@/lib/notify/slack";
import type { Alert } from "@/lib/types/database";

const SECRET = "a-test-secret-that-is-long-enough-to-use";
const ctx = (source: "email" | "slack" = "email"): MessageContext => ({ appUrl: "https://app.example", brandId: "b1", source, secret: SECRET });
const NOW = Date.parse("2026-12-30T10:00:00Z");

const alert = (over: Partial<Alert> = {}): Alert =>
  ({
    id: 7, created_at: "2026-12-30T09:00:00Z", competitor_id: "c1", competitor_name: "PeakNutri", signal_type: "inventory_status", severity: "high",
    summary: "The gummies are sold out.", impact: "Your gummies are the closest alternative.", recommended_action: "Raise your bid on the exact term.",
    product_title: "Creatine Gummies", product_url: "https://rival.example/products/gummies", currency: "USD", previous_price: null, current_price: null, delta_pct: null,
    ai_available: true, impact_score: 80, event: "sold_out", matched_product: null, move_channel: "google_shopping",
    facts: { ads: { status: "found", count: 1, dead_end: "sold_out", since: "2026-12-12", url: "https://www.facebook.com/ads/library/?id=1" } },
    ...over,
  }) as Alert;

afterEach(() => vi.unstubAllEnvs());

describe("signed links", () => {
  const claim: LinkClaim = { brandId: "b1", alertId: 7, source: "email", act: "open", what: "rival_link", href: "https://rival.example/" };

  it("gives back exactly what was signed", () => {
    expect(readLinkToken(linkToken(claim, SECRET, NOW), SECRET, NOW)).toMatchObject(claim);
  });
  it("refuses one that was changed, signed by someone else, out of date or nonsense", () => {
    const token = linkToken(claim, SECRET, NOW);
    const [payload, signature] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ ...claim, href: "https://evil.example/", exp: 9e9 })).toString("base64url");
    expect(readLinkToken(`${forged}.${signature}`, SECRET, NOW)).toBeNull();
    expect(readLinkToken(token, `${SECRET}x`, NOW)).toBeNull();
    expect(readLinkToken(token, SECRET, NOW + 31 * 86_400_000)).toBeNull();
    for (const bad of ["", ".", payload, `${payload}.`, `${token}.x`, "a.b"]) expect(readLinkToken(bad, SECRET, NOW)).toBeNull();
  });
  it("never opens anything but a web page, even when signed", () => {
    expect(readLinkToken(linkToken({ ...claim, href: "javascript:alert(1)" }, SECRET, NOW), SECRET, NOW)).toBeNull();
    expect(webAddress("data:text/html,x")).toBeNull();
    expect(webAddress("https://ok.example/a")).toBe("https://ok.example/a");
  });
  it("treats a short secret as none", () => {
    vi.stubEnv("LINK_SIGNING_SECRET", "short");
    expect(linkSecret()).toBeNull();
    vi.stubEnv("LINK_SIGNING_SECRET", SECRET);
    expect(linkSecret()).toBe(SECRET);
  });
});

describe("an alert message", () => {
  it("has the three parts in order, with the ad's state in its label", () => {
    const message = alertMessage(ctx(), [alert()]);
    expect(message.blocks.flatMap((b) => (b.kind === "section" ? [b.label] : []))).toEqual([
      "1. What changed", "2. Impact on your store", "3. One recommended move (Google Shopping and Search ads, about 15 minutes)",
    ]);
    expect(message.tags.map((tag) => tag.label)).toEqual(["High priority", "Stockout arbitrage", "Ads to a sold-out page"]);
    expect(message.subject).toBe("PeakNutri: Sold out: Creatine Gummies");
  });

  it("leads with the most urgent and lists the rest", () => {
    const message = alertMessage(ctx(), [alert({ id: 1, severity: "medium" }), alert({ id: 2, facts: {} }), alert({ id: 3 })]);
    const links = message.blocks.find((b) => b.kind === "links")!;
    expect(links.kind === "links" && links.links.at(-1)!.href).toBe("https://app.example/alerts?alert=3");
    const list = message.blocks.find((b) => b.kind === "list")!;
    expect(list.kind === "list" && list.items).toHaveLength(2);
    expect(message.subject).toMatch(/and 2 more$/);
  });

  it("offers a draft only for one of their channels, and says so when no move fits their rules", () => {
    const labels = (a: Alert) => alertMessage(ctx(), [a]).blocks.flatMap((b) => (b.kind === "links" ? b.links.map((l) => l.label) : []));
    expect(labels(alert())).toContain("Write the Google Shopping and Search ads draft");
    expect(labels(alert({ move_channel: "store", product_url: null, facts: {} }))).toEqual(["Open in REAL-LEAD"]);
    expect(renderEmail(alertMessage(ctx(), [alert({ recommended_action: "", move_channel: null })])).text).toContain("Holding steady is fine");
  });

  it("keeps the signed part of a link after the #, where servers never see it", () => {
    const { html } = renderEmail(alertMessage(ctx(), [alert()]));
    expect(html).toContain("https://app.example/go#");
    expect(html).not.toMatch(/\/go\?/);
  });
});

describe("somebody else's words cannot break out", () => {
  const nasty = alert({
    competitor_name: `Evil"><img src=x onerror=alert(1)>`,
    product_title: "Gummies <!channel>\r\nBcc: all@example.com",
    summary: `<script>steal()</script> <https://evil.example|click>`,
    product_url: `https://rival.example/products/a"onmouseover="x`,
  });
  it("in an email", () => {
    const { html, subject } = renderEmail(alertMessage(ctx(), [nasty]));
    expect(html).not.toMatch(/<script|<img|onmouseover="/);
    expect(subject).not.toMatch(/[\r\n]/);
  });
  it("in Slack", () => {
    const body = JSON.stringify(renderSlack(alertMessage(ctx("slack"), [nasty])));
    expect(body).not.toContain("<!channel>");
    expect(body).not.toContain("<https://evil.example|click>");
    expect(body).toContain("&lt;!channel&gt;");
  });
  it("and a link in Slack ends where it should", () => {
    const post = renderSlack({ ...testMessage(ctx("slack")), blocks: [{ kind: "links", links: [{ label: "a|b>c", href: "https://x.example/?a=1|2>3&b" }] }] });
    expect(JSON.stringify(post)).toContain("<https://x.example/?a=1%7C2&gt;3&amp;b|a/b&gt;c>");
  });
});

describe("asking how it went", () => {
  it("has one question link for each alert, and never asks in the address bar", () => {
    const text = renderEmail(checkInMessage(ctx(), [alert(), alert({ id: 8 })])).text;
    const tokens = [...text.matchAll(/go#(\S+)/g)].map((m) => readLinkToken(m[1], SECRET)!);
    expect(tokens.map((t) => [t.act, t.alertId])).toEqual([["answer", 7], ["answer", 8]]);
    expect(text).toContain("never held against the advice");
  });
});

describe("Monday's summary", () => {
  it("is not sent when there is nothing in it", () => {
    expect(weeklyMessage(ctx(), { digest: { sections: [], important: 4 }, acted: [], briefs: [] })).toBeNull();
  });
  it("lists the quiet changes, asks whether last week's move worked, and points to a new brief", () => {
    const quiet = Array.from({ length: 6 }, (_, i) => alert({ id: 10 + i, event: "launch", severity: "low", facts: {}, product_title: `P${i}` }));
    const message = weeklyMessage(ctx(), {
      digest: { sections: [{ title: "New products", note: "", alerts: quiet }], important: 1 },
      acted: [alert()],
      briefs: [{ competitor_id: "c1", competitor_name: "PeakNutri" }],
    })!;
    const { text } = renderEmail(message);
    expect(message.subject).toBe("Your competitors last week: 6 smaller changes");
    expect(text).toContain("and 2 more like this");
    expect(text).toContain("DID IT WORK?");
    expect(text).toContain("https://app.example/reports?brief=c1");
    expect(renderSlack(message).blocks.length).toBeLessThanOrEqual(50);
  });
});
