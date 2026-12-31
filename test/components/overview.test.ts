// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Alert, AlertAnalysis } from "@/lib/types/database";

const read = vi.hoisted(() => vi.fn());
const unread = vi.hoisted(() => vi.fn());
const openChat = vi.hoisted(() => vi.fn());
const analysis = vi.hoisted(() => ({ start: vi.fn(), done: (() => {}) as (row: unknown) => void }));
vi.mock("@/app/actions/alerts", () => ({ markAlertRead: read, markAlertUnread: unread }));
vi.mock("@/app/actions/follow-ups", () => ({ noteAction: vi.fn() }));
vi.mock("@/app/actions/feedback", () => ({ submitFeedback: vi.fn(), submitDraftFeedback: vi.fn(), saveContextAnswer: vi.fn(), submitOptionChoice: vi.fn(), submitOptionOutcome: vi.fn() }));
vi.mock("@/components/chat-provider", () => ({ useChat: () => ({ openChat }) }));
vi.mock("@/components/analysis/use-analysis", () => ({
  useAnalysis: (_id: number, onAnalysed: (row: unknown) => void) => {
    analysis.done = onAnalysed;
    return { status: "idle", phases: [], writing: false, completing: false, startedAt: null, error: null, start: analysis.start, stop: vi.fn(), part: null };
  },
}));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));

const { Changes } = await import("@/components/overview/changes");
const { FindMore } = await import("@/components/overview/find-more");
const { NextStep } = await import("@/components/alerts/next-step");
const { changesByCompetitor } = await import("@/lib/overview");

const alert = (id: number, over: Partial<Alert> = {}): Alert =>
  ({
    id,
    created_at: "2026-12-29T10:00:00Z",
    competitor_id: "a",
    competitor_name: "Acme",
    signal_type: "sku_price_change",
    event: "price_cut",
    severity: "high",
    ai_available: true,
    is_read: false,
    summary: "Acme cut the price.",
    impact: "It now undercuts your best-selling bag by two dollars, and shoppers comparing the two will notice it straight away. Your subscription is still cheaper per cup. Nothing suggests it will last.",
    recommended_action: "Hold your price and offer a bundle.",
    product_title: "House Blend",
    previous_price: 20,
    current_price: 18,
    currency: "USD",
    delta_pct: -10,
    facts: {},
    ...over,
  }) as Alert;

const written = { alert_id: 1, alternatives: [{ approach: "Free shipping", action: "Offer it on two bags.", tradeoff: "Costs you postage." }, { approach: "Wait a week", action: "Watch it.", tradeoff: "You may lose sales." }] } as unknown as AlertAnalysis;

const press = (name: RegExp | string) => fireEvent.click(screen.getByRole("button", { name }));
const mount = (alerts: Alert[], competitors = [{ id: "a", name: "Acme", active: true }], saved: AlertAnalysis[] = []) =>
  render(createElement(Changes, { ...changesByCompetitor(competitors, alerts), readings: { analyses: saved, drafts: [], feedback: [], optionFeedback: [], profile: null } }));

beforeEach(() => {
  read.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const region = () => within(screen.getByRole("region", { name: "The change you opened" }));

describe("Changes", () => {
  const two = [
    { id: "a", name: "Acme", active: true },
    { id: "b", name: "Bolt", active: true },
  ];

  it("opens on the first change of the competitor that needs the most, so nothing is blank", () => {
    mount([alert(1), alert(2, { severity: "low", product_title: "Mug" }), alert(3, { competitor_id: "b", competitor_name: "Bolt", severity: "low" })], two);
    // Only what is important is counted beside the name.
    expect(screen.getByRole("button", { name: /Acme.*1 to look at/ }).getAttribute("aria-expanded")).toBe("true");
    expect(screen.getByRole("button", { name: /Bolt/ }).getAttribute("aria-expanded")).toBe("false");
    expect(region().getByRole("heading", { name: /on House Blend/ })).not.toBeNull();
  });

  it("opens on what was measured. What AI wrote on an older alert waits behind a choice", () => {
    mount([alert(1)]);
    const reading = region();
    expect(reading.getByText("They cut the price of House Blend by 10%, from $20.00 to $18.00.")).not.toBeNull();
    expect(reading.queryByText("Hold your price and offer a bundle.")).toBeNull();
    expect(reading.queryByText(/It now undercuts/)).toBeNull();
    expect(reading.getByText("Evidence and rating")).not.toBeNull();
  });

  it("keeps one competitor and one change open at a time", () => {
    mount([alert(1), alert(2, { product_title: "Dark Roast" }), alert(3, { competitor_id: "b", competitor_name: "Bolt", product_title: "Mug" })], two);
    press(/on Dark Roast/);
    expect(screen.getAllByText("AI inference")).toHaveLength(1);
    expect(region().getByRole("heading", { name: /on Dark Roast/ })).not.toBeNull();
    // Another competitor closes the first, and its own first change takes over the right.
    press(/Bolt/);
    expect(screen.queryByText(/on Dark Roast/)).toBeNull();
    expect(region().getByRole("heading", { name: /on Mug/ })).not.toBeNull();
  });

  it("lets a competitor be closed again without losing what is being read", () => {
    mount([alert(1)]);
    press(/Acme/);
    expect(screen.queryByRole("button", { name: /on House Blend/ })).toBeNull();
    expect(region().getByRole("heading", { name: /on House Blend/ })).not.toBeNull();
  });

  it("shows the list first on a phone, and a change only once it is picked", () => {
    mount([alert(1)]);
    const list = () => screen.getByRole("button", { name: /Acme/ }).closest("section")!;
    // jsdom has no page width, so this checks the class that hides one of the two on a phone.
    expect(list().classList.contains("hidden")).toBe(false);
    press(/on House Blend/);
    expect(list().classList.contains("hidden")).toBe(true);
    press("All changes");
    expect(list().classList.contains("hidden")).toBe(false);
  });

  it("leads somewhere even when a competitor has changed nothing", () => {
    mount([alert(1, { event: "first_check", facts: { product_count: 5 } })]);
    const line = screen.getByRole("link", { name: /Acme/ });
    expect(line.getAttribute("href")).toBe("/competitors");
    expect(within(line).getByText(/5 products watched/)).not.toBeNull();
    expect(screen.queryByText(/to look at/)).toBeNull();
    // Nothing to read yet, so the right says what to do instead.
    expect(screen.getByRole("link", { name: "Go to Run now" }).getAttribute("href")).toBe("/competitors");
  });

  it("keeps competitors no longer followed behind one line", () => {
    mount([alert(1, { competitor_id: null, competitor_name: "Gone" })]);
    expect(screen.queryByText("Gone")).toBeNull();
    press(/1 competitor you no longer follow/);
    expect(screen.getByText("Gone")).not.toBeNull();
    // Kept to look back on. It does not ask for anything.
    expect(screen.queryByText(/to look at/)).toBeNull();
  });

  it("marks one read, and puts it back if that was not saved", async () => {
    read.mockResolvedValue({ ok: false, error: "Couldn't mark that as read. Try again." });
    mount([alert(1)]);
    press("Mark as read");
    expect(read).toHaveBeenCalledWith(1);
    expect(screen.queryByText(/to look at/)).toBeNull();
    await waitFor(() => expect(screen.getByText(/Couldn't mark that as read/)).not.toBeNull());
    expect(screen.getByText(/to look at/)).not.toBeNull();
    expect(screen.getByRole("button", { name: "Mark as read" })).not.toBeNull();
  });
});

describe("AI inference", () => {
  const FACTS = { impact: null, recommended_action: "" } as const;
  const open = (over: Partial<Alert> = FACTS, saved: AlertAnalysis[] = []) => {
    mount([alert(1, over)], undefined, saved);
    return region();
  };

  it("writes nothing until something is picked, and then only that", () => {
    const reading = open();
    expect(reading.getByText("Written only when you ask")).not.toBeNull();
    expect(analysis.start).not.toHaveBeenCalled();
    press("What it means for me");
    expect(analysis.start).toHaveBeenCalledExactlyOnceWith("meaning");
    press("What I could do");
    expect(analysis.start).toHaveBeenLastCalledWith("options");
    expect(analysis.start).toHaveBeenCalledTimes(2);
  });

  it("lists the channels for ready-to-use text without writing any", () => {
    open();
    press("Ready-to-use text");
    expect(analysis.start).not.toHaveBeenCalled();
  });

  it("opens what is already saved for free, including what an older alert came with", () => {
    const reading = open({});
    expect(reading.getByText("Open what was written")).not.toBeNull();
    press(/What it means for me.*saved/);
    expect(reading.getByText(/^It now undercuts/)).not.toBeNull();
    press(/What I could do.*saved/);
    expect(reading.getByText("Hold your price and offer a bundle.")).not.toBeNull();
    expect(reading.queryByText(/^It now undercuts/)).toBeNull();
    expect(analysis.start).not.toHaveBeenCalled();
    press("Show another option");
    expect(analysis.start).toHaveBeenCalledExactlyOnceWith("options");
  });

  it("is not offered for a store's first check, which is not a change", () => {
    mount([alert(1, { event: "first_check" })]);
    expect(screen.queryByText("AI inference")).toBeNull();
  });
});

describe("NextStep", () => {
  const FEEDBACK = { verdict: undefined, onVerdict: vi.fn(), option: () => undefined, onOption: vi.fn() };
  const onAnother = vi.fn();
  const step = (over: Partial<Alert> = {}, saved: AlertAnalysis | null = null) =>
    render(createElement(NextStep, { alert: alert(1, over), analysis: saved, onAnother, feedback: FEEDBACK }));

  it("shows one suggestion, and writes another only when asked", () => {
    step();
    expect(screen.getByText("Hold your price and offer a bundle.")).not.toBeNull();
    expect(onAnother).not.toHaveBeenCalled();
    press("Show another option");
    expect(onAnother).toHaveBeenCalledTimes(1);
  });

  it("steps through options already written without paying for them again", () => {
    step({}, written);
    press("Show another option");
    expect(screen.getByText("Free shipping")).not.toBeNull();
    expect(screen.getByText("Option 2 of 3")).not.toBeNull();
    expect(screen.queryByText("Wait a week")).toBeNull();
    expect(screen.queryByText("Hold your price and offer a bundle.")).toBeNull();
    press("Show another option");
    expect(screen.getByText("Wait a week")).not.toBeNull();
    expect(screen.getByText("Those are all the options.")).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Show another option" })).toBeNull();
    press("Go back");
    expect(screen.getByText("Free shipping")).not.toBeNull();
    expect(onAnother).not.toHaveBeenCalled();
  });

  it("starts on the new ones after another was asked for", () => {
    render(createElement(NextStep, { alert: alert(1), analysis: written, onAnother, fresh: true, feedback: FEEDBACK }));
    expect(screen.getByText("Free shipping")).not.toBeNull();
    expect(screen.getByText("Option 2 of 3")).not.toBeNull();
  });

  it("asks about the option on screen, in the words that fit it", () => {
    step({}, written);
    expect(screen.getByText("Was this recommendation useful?")).not.toBeNull();
    press("Show another option");
    expect(screen.queryByText("Was this recommendation useful?")).toBeNull();
    expect(screen.getByRole("button", { name: "I'll go with this" })).not.toBeNull();
  });

  it("opens a chat about the option on screen", () => {
    step({}, written);
    press("Show another option");
    press("Ask about this");
    expect(openChat).toHaveBeenCalledWith(expect.objectContaining({ alertId: 1, anchor: "alternative" }));
  });
});

describe("FindMore", () => {
  const show = (props: { following: number; limit: number; suggestions: number }) => {
    render(createElement(FindMore, props));
    return screen.getByRole("link");
  };

  it("leads to Competitors when there is no room, and says why", () => {
    const link = show({ following: 2, limit: 2, suggestions: 2 });
    expect(link.getAttribute("href")).toBe("/competitors");
    expect(link.textContent).toContain("You're following 2 of 2 competitors");
    expect(link.textContent).toContain("Remove one to follow another");
  });

  it("leads to Store setup when there is room", () => {
    const link = show({ following: 1, limit: 2, suggestions: 1 });
    expect(link.getAttribute("href")).toBe("/store-setup");
    expect(link.textContent).toContain("1 more store matches your business. You can follow 1 more.");
  });
});
