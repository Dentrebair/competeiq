// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { DecisionProfile } from "@/lib/decision-context";
import type { Alert, ChannelDraft } from "@/lib/types/database";

const actions = vi.hoisted(() => ({ answer: vi.fn(), note: vi.fn() }));
vi.mock("@/app/actions/feedback", () => ({ submitDraftFeedback: actions.answer }));
vi.mock("@/app/actions/follow-ups", () => ({ noteAction: actions.note }));
vi.mock("@/lib/progress-color", async (original) => ({ ...(await original<object>()), holdAtComplete: async () => {} }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }));

const { ChannelDrafts } = await import("@/components/channels/channel-drafts");
const { useDraftStore } = await import("@/components/channels/use-channel-drafts");

const saved = (over: Partial<ChannelDraft> = {}) =>
  ({
    id: "d1", alert_id: 7, channel: "seo", feedback: null, created_at: "2026-12-28T10:00:00Z",
    draft: {
      diagnosis: "People will compare.", recommended_move: "Publish a comparison page.", execution_steps: ["Write it."],
      asset: { type: "Page outline", content: "Title: Better espresso\nHeading: Why" }, own_products: [], sources: ["alert", "store_setup"], confidence: "medium",
    },
    ...over,
  }) as ChannelDraft;

const show = (drafts: ChannelDraft[] = [], over: { alert?: object; profile?: object | null } = {}) => {
  const alert = { id: 7, event: "price_cut", ...over.alert } as Alert;
  const profile = (over.profile === null ? null : { stage: "growth", active_channels: ["seo", "email_sms_klaviyo"], ...over.profile }) as DecisionProfile | null;
  const Host = () => createElement(ChannelDrafts, { alert, profile, store: useDraftStore(drafts) });
  return render(createElement(Host));
};
const button = (name: RegExp) => screen.getByRole("button", { name });
const replies = (...frames: object[]) => new Response(frames.map((f) => JSON.stringify(f)).join("\n"), { status: 200 });

const fetchMock = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  actions.answer.mockResolvedValue({ ok: true });
  actions.note.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("ChannelDrafts", () => {
  it("offers the owner's own channels and spends nothing until one is opened", () => {
    show();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Search engines (SEO)", "Email and SMS"]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("writes a draft when a channel is opened, then opens it for free", async () => {
    fetchMock.mockResolvedValue(replies({ type: "step", label: "Writing the draft" }, { type: "done", draft: saved() }));
    show();
    fireEvent.click(button(/SEO/));
    expect(await screen.findByText("Publish a comparison page.")).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ alertId: 7, channel: "seo" });
    fireEvent.click(button(/SEO.*saved/));
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("opens the newest saved draft, and only writes another when asked", () => {
    show([saved({ id: "old", created_at: "2026-12-01T00:00:00Z", draft: { ...saved().draft, recommended_move: "Old plan." } }), saved()]);
    fireEvent.click(button(/SEO/));
    expect(screen.getByText("Publish a comparison page.")).toBeTruthy();
    expect(screen.queryByText("Old plan.")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockReturnValue(new Promise(() => {}));
    fireEvent.click(button(/Write another version/));
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("explains why there is no draft, without showing the rejected one", async () => {
    fetchMock.mockResolvedValue(replies({ type: "fallback", note: { reason: "checks", what: "Acme: 20% price cut", checks: ["Look at their page."] } }));
    show();
    fireEvent.click(button(/SEO/));
    expect(await screen.findByText(/broke one of your rules/)).toBeTruthy();
    expect(screen.getByText("Look at their page.")).toBeTruthy();
    expect(button(/Try again/)).toBeTruthy();
  });

  it("shows why it was refused", async () => {
    fetchMock.mockResolvedValue(Response.json({ error: "Today's limit is used up." }, { status: 429 }));
    show();
    fireEvent.click(button(/SEO/));
    expect((await screen.findByRole("alert")).textContent).toBe("Today's limit is used up.");
  });

  it("stops the request when asked", async () => {
    fetchMock.mockReturnValue(new Promise(() => {}));
    show();
    fireEvent.click(button(/SEO/));
    fireEvent.click(button(/^Stop$/));
    expect((fetchMock.mock.calls[0][1].signal as AbortSignal).aborted).toBe(true);
    expect(button(/Write the draft/)).toBeTruthy();
  });

  it("saves what the owner did with it, and takes it back if that fails", async () => {
    actions.answer.mockResolvedValue({ ok: false, error: "Couldn't save." });
    show([saved()]);
    fireEvent.click(button(/SEO/));
    fireEvent.click(button(/It got results/));
    expect(actions.answer).toHaveBeenCalledWith("d1", "drove_results");
    await screen.findByText("Couldn't save.");
    await waitFor(() => expect(button(/It got results/).getAttribute("aria-pressed")).toBe("false"));
  });

  it("points to Store setup without channels, and stays out of the first look at a store", () => {
    show([], { profile: null });
    expect(screen.getByRole("link").getAttribute("href")).toBe("/store-setup");
    cleanup();
    expect(show([], { alert: { event: "first_check" } }).container.innerHTML).toBe("");
  });
});
