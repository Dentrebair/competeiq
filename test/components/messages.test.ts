// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Readings } from "@/lib/readings";
import type { Alert, BrandDelivery } from "@/lib/types/database";

import "./dialog-support";

const actions = vi.hoisted(() => ({ feedback: vi.fn(), set: vi.fn(), connect: vi.fn(), disconnect: vi.fn(), test: vi.fn(), note: vi.fn() }));
vi.mock("@/app/actions/feedback", () => ({ submitFeedback: actions.feedback, submitDraftFeedback: vi.fn(), saveContextAnswer: vi.fn(), submitOptionChoice: vi.fn(), submitOptionOutcome: vi.fn() }));
vi.mock("@/app/actions/delivery", () => ({ setDelivery: actions.set, connectSlack: actions.connect, disconnectSlack: actions.disconnect, sendTest: actions.test }));
vi.mock("@/app/actions/follow-ups", () => ({ noteAction: actions.note }));
vi.mock("@/app/actions/alerts", () => ({ markAlertRead: vi.fn().mockResolvedValue({ ok: true }), markAlertUnread: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/components/chat-provider", () => ({ useChat: () => ({ openChat: vi.fn() }) }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }));
vi.mock("@/lib/supabase/client", () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { createClient: () => ({ channel: () => channel, removeChannel: vi.fn() }) };
});

const { AlertsView } = await import("@/components/alerts/alerts-view");
const { FollowUpQuestions } = await import("@/components/alerts/follow-up-questions");
const { AlertDelivery } = await import("@/components/store-setup/alert-delivery");
const { GoLink } = await import("@/components/go/go-link");
const { Dialog } = await import("@/components/ui/dialog");

const button = (name: RegExp | string) => screen.getByRole("button", { name });
const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  Element.prototype.scrollIntoView = vi.fn();
  for (const action of [actions.feedback, actions.set, actions.connect, actions.disconnect, actions.test]) action.mockResolvedValue({ ok: true, notice: null });
  actions.note.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const alert = (id: number, over: Partial<Alert> = {}) =>
  ({
    id, competitor_id: "c1", competitor_name: "Rival", signal_type: "inventory_status", severity: "high", event: "sold_out", facts: {}, summary: `Thing ${id} sold out.`,
    product_title: `Thing ${id}`, product_url: "https://rival.example/products/thing", impact: "i", recommended_action: "Feature yours.", created_at: "2026-12-29T00:00:00Z",
    is_read: false, ai_available: true, currency: "USD", previous_price: null, current_price: null, delta_pct: null, matched_product: null, move_channel: null, impact_score: null, workflow: "worker", ...over,
  }) as unknown as Alert;
const profile = { stage: "growth", active_channels: ["seo", "email_sms_klaviyo"], hero_products: [], categories: [], priorities: null } as unknown as Readings["profile"];
const view = (over: Partial<ComponentProps<typeof AlertsView>> = {}) =>
  render(
    createElement(AlertsView, {
      initialAlerts: [alert(1), alert(2, { severity: "low" })],
      competitors: [{ id: "c1", name: "Rival" }],
      readings: { analyses: [], drafts: [], feedback: [], optionFeedback: [], profile },
      ...over,
    }),
  );
const opened = () => within(screen.getByRole("region", { name: "The alert you opened" }));

describe("a link from a message", () => {
  it("opens its alert, on whichever tab it is, at the channel it named, and writes nothing by itself", () => {
    view({ link: { alertId: 2, channel: "email_sms_klaviyo" } });
    expect(button(/^Smaller/).getAttribute("aria-pressed")).toBe("true");
    expect(opened().getByRole("heading", { name: /Thing 2/ })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Email and SMS/ }).getAttribute("aria-pressed")).toBe("true");
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts on what is important without one", () => {
    view();
    expect(button(/^Important/).getAttribute("aria-pressed")).toBe("true");
    expect(opened().getByRole("heading", { name: /Thing 1/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Thing 2/ })).toBeNull();
  });

  it("notes that they went to look at the competitor, and never links to anything but the web", () => {
    view({ link: { alertId: 1 } });
    fireEvent.click(screen.getByRole("link", { name: "Open their product" }));
    expect(actions.note).toHaveBeenCalledWith(1, "rival_link");
    cleanup();
    view({ initialAlerts: [alert(1, { product_url: "javascript:alert(1)" })], link: { alertId: 1 } });
    expect(document.querySelector('a[href^="javascript"]')).toBeNull();
  });
});

describe("the list of alerts", () => {
  it("keeps the alert open after it is marked as read, and moves it to its own tab", () => {
    view();
    fireEvent.click(button("Mark as read"));
    expect(opened().getByRole("heading", { name: /Thing 1/ })).toBeTruthy();
    expect(button("Mark as unread")).toBeTruthy();
    expect(button(/^Earlier 1/)).toBeTruthy();
    expect(screen.getByText("You're all caught up.")).toBeTruthy();
  });

  it("asks nothing of a store they no longer follow, and keeps what it did", () => {
    view({ initialAlerts: [alert(1), alert(4, { competitor_id: null, competitor_name: "Gone" })] });
    expect(button(/^Important 1/)).toBeTruthy();
    fireEvent.click(button(/^Earlier 1/));
    expect(button(/Thing 4/)).toBeTruthy();
  });

  it("finds one by name, and says so when nothing matches", () => {
    view({ initialAlerts: [alert(1), alert(3)] });
    const search = screen.getByRole("searchbox", { name: "Search alerts" });
    fireEvent.change(search, { target: { value: "thing 3" } });
    expect(screen.queryByRole("button", { name: /Thing 1/ })).toBeNull();
    fireEvent.change(search, { target: { value: "nothing like it" } });
    fireEvent.click(button("Clear the search"));
    expect(button(/Thing 1/)).toBeTruthy();
  });
});

describe("asking how it went", () => {
  const items = [{ alertId: 5, ask: "how" as const, title: "Rival: Dark Roast sold out" }];
  const ask = (onAnswered = vi.fn()) => (render(createElement(FollowUpQuestions, { items, heading: "How did it go?", onAnswered })), onAnswered);

  it("saves one tap, and keeps being busy apart from being irrelevant", async () => {
    const heard = ask();
    fireEvent.click(button("No time yet"));
    await waitFor(() => expect(heard).toHaveBeenCalledWith(5, { verdict: "no_time", reason: null }));
    expect(actions.feedback).toHaveBeenLastCalledWith(5, "no_time", null);
    fireEvent.click(button(/Not relevant/));
    await waitFor(() => expect(actions.feedback).toHaveBeenLastCalledWith(5, "not_useful", "not_relevant"));
  });

  it("takes the answer back when it was not saved", async () => {
    actions.feedback.mockRejectedValue(new Error("offline"));
    const heard = ask();
    fireEvent.click(button("I did it"));
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't save");
    expect(button("I did it").getAttribute("aria-pressed")).toBe("false");
    expect(heard).not.toHaveBeenCalled();
  });

  it("shows nothing when there is nothing to ask", () => {
    const { container } = render(createElement(FollowUpQuestions, { items: [], heading: "x" }));
    expect(container.innerHTML).toBe("");
  });
});

describe("where alerts go", () => {
  const show = (settings: Partial<BrandDelivery> | null = null, last = {}) =>
    render(createElement(AlertDelivery, { email: "me@shop.example", settings: settings && ({ email_on: false, slack_connected: false, weekly_on: true, email: null, ...settings } as BrandDelivery), last }));
  const toggle = (name: RegExp) => screen.getByRole<HTMLInputElement>("switch", { name });
  const panel = () => document.getElementById("alerts") as HTMLDetailsElement;

  it("is folded away until it is wanted, and open for somebody a message sent there", () => {
    show({ email_on: true });
    expect(panel().open).toBe(false);
    expect(within(panel()).getByText("Email", { selector: "summary *" })).toBeTruthy();
    cleanup();
    window.history.replaceState(null, "", "/store-setup#alerts");
    show();
    expect(panel().open).toBe(true);
    window.history.replaceState(null, "", "/");
  });

  it("is nowhere until they say, and then only to their own address", async () => {
    show();
    expect(toggle(/by email/).checked).toBe(false);
    expect(toggle(/Monday/).disabled).toBe(true);
    expect(screen.getByText(/me@shop.example/)).toBeTruthy();
    fireEvent.click(toggle(/by email/));
    await waitFor(() => expect(actions.set).toHaveBeenCalledWith("email_on", true));
    expect(await screen.findByRole("button", { name: /test email/ })).toBeTruthy();
  });

  it("goes back when it could not be saved, and says why", async () => {
    actions.set.mockResolvedValue({ ok: false, error: "Couldn't save that." });
    show();
    fireEvent.click(toggle(/by email/));
    expect((await screen.findByRole("alert")).textContent).toContain("Couldn't save");
    expect(toggle(/by email/).checked).toBe(false);
  });

  it("keeps the Slack address hidden while it is typed, and gone once it is saved", async () => {
    show();
    const box = screen.getByLabelText<HTMLInputElement>(/Slack webhook/);
    expect(box.type).toBe("password");
    fireEvent.change(box, { target: { value: "https://hooks.slack.com/services/T/B/x" } });
    fireEvent.click(button("Connect"));
    expect(await screen.findByText(/Slack is connected/)).toBeTruthy();
    expect(document.body.innerHTML).not.toContain("hooks.slack.com/services/T/B/x");
  });

  it("says when messages stopped getting through", () => {
    show({ slack_connected: true }, { slack: { status: "failed", error: "Slack no longer accepts this address. Connect it again.", created_at: "2026-12-29T00:00:00Z" } });
    expect(screen.getByRole("alert").textContent).toMatch(/didn't get through.*Connect it again/);
  });
});

describe("the page a message links to", () => {
  const arrive = (hash: string, ...replies: [number, object][]) => {
    window.history.replaceState(null, "", `/go${hash}`);
    for (const [status, body] of replies) fetchMock.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
    render(createElement(GoLink));
  };
  const sent = (call: number) => JSON.parse(fetchMock.mock.calls[call][1].body);

  it("takes the signed part out of the address bar, asks once, and saves on a tap", async () => {
    arrive("#token.sig", [200, { ask: "how", title: "Rival: Dark Roast sold out" }], [200, { ok: true }]);
    expect(await screen.findByText("Rival: Dark Roast sold out")).toBeTruthy();
    expect(window.location.hash).toBe("");
    expect(sent(0)).toEqual({ token: "token.sig" });
    fireEvent.click(button("I did it"));
    expect(await screen.findByText(/Saved, thank you/)).toBeTruthy();
    expect(sent(1)).toEqual({ token: "token.sig", answer: "acted_on" });
  });

  it("offers a way on when the link has run out or is missing", async () => {
    arrive("#old.sig", [410, { error: "This link has run out." }]);
    expect((await screen.findByRole("alert")).textContent).toContain("run out");
    expect(screen.getByRole("link", { name: /your alerts/ }).getAttribute("href")).toBe("/alerts");
    cleanup();
    arrive("");
    expect((await screen.findByRole("alert")).textContent).toContain("isn't complete");
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe("a window over the page", () => {
  it("lets its owner decide when it closes: on Escape, and on a click outside but not inside", () => {
    const close = vi.fn();
    // eslint-disable-next-line react/no-children-prop -- Dialog requires children, which createElement's third argument does not satisfy
    render(createElement(Dialog, { label: "Menu", title: "Menu", onClose: close, children: createElement("p", null, "Inside") }));
    const dialog = screen.getByRole("dialog", { name: "Menu" });
    fireEvent.click(within(dialog).getByText("Inside"));
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(dialog);
    const escape = new Event("cancel", { cancelable: true });
    dialog.dispatchEvent(escape);
    expect(close).toHaveBeenCalledTimes(2);
    expect(escape.defaultPrevented).toBe(true);
  });
});
