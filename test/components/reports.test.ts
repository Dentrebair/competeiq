// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/app/actions/digest", () => ({ requestDigest: vi.fn() }));
vi.mock("@/app/actions/review-briefs", () => ({ requestReviewBrief: vi.fn() }));
vi.mock("@/components/chat-provider", () => ({ useChat: () => ({ openChat: vi.fn() }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/lib/supabase/client", () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { createClient: () => ({ channel: () => channel, removeChannel: vi.fn() }) };
});

import { ReportsView } from "@/components/reports/reports-view";
import { RealTalkOff } from "@/components/reports/review-briefs";
import { WeeklyDigestPanel } from "@/components/reports/weekly-digest";
import type { Alert } from "@/lib/types/database";

const NOW = Date.parse("2026-12-31T12:00:00Z");
const text = () => document.body.textContent ?? "";
const change = (over: Partial<Alert> = {}) =>
  ({
    id: 1, created_at: "2026-12-23T12:00:00Z", competitor_name: "Rival", signal_type: "catalog_change", severity: "low", summary: "s",
    ai_available: true, is_read: false, product_title: "Tee", event: "launch", facts: {}, currency: "USD", ...over,
  }) as Alert;

afterEach(cleanup);

describe("a week with nothing in it", () => {
  const show = (lastCheck: string | null, alerts: Alert[] = []) => render(createElement(WeeklyDigestPanel, { alerts, now: NOW, lastCheck }));

  it("says no store has been checked lately, and where to do it", () => {
    show("2026-10-18T04:34:39Z");
    expect(text()).toMatch(/No store has been checked since .*Oct/);
    expect(screen.getByRole("link", { name: "Open Competitors" }).getAttribute("href")).toBe("/competitors");
    expect(text()).not.toContain("Last week");
  });

  it("does not blame a missing check when there was one", () => {
    show("2026-12-29T04:00:00Z");
    expect(text()).toContain("Nothing changed in the last two weeks.");
  });

  it("says so when no store has ever been checked", () => {
    show(null);
    expect(text()).toContain("No store has been checked yet");
  });

  it("keeps the two weeks to choose from as soon as one has a change, even only a big one", () => {
    show("2026-12-23T12:00:00Z", [change({ severity: "high", event: "promotion" })]);
    expect(text()).toContain("Last week");
    expect(text()).toContain("1 bigger change needed attention.");
  });
});

describe("a briefing", () => {
  it("says how many changes it would read", () => {
    render(createElement(ReportsView, { initialDigests: [], unread: 2 }));
    expect(text()).toContain("AI reads your 2 unread changes");
    expect(screen.getByRole("button", { name: "Write a briefing" })).toBeTruthy();
  });

  it("is not offered when there is nothing to read", () => {
    render(createElement(ReportsView, { initialDigests: [], unread: 0 }));
    expect(text()).toContain("nothing to sum up");
    expect(screen.queryByRole("button")).toBeNull();
  });
});

it("shows that Real talk exists while it is off, with nothing to press", () => {
  render(createElement(RealTalkOff));
  expect(text()).toContain("Not switched on for your account yet.");
  expect(screen.queryByRole("button")).toBeNull();
});
