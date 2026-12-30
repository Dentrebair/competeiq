// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LaunchPlan } from "@/lib/blueprint/plan";
import type { Blueprint } from "@/lib/types/database";

import { priced, product, report, rival, storefront } from "../blueprint/helpers";

const mocks = vi.hoisted(() => ({ request: vi.fn(), answer: vi.fn(), watch: vi.fn(), refresh: vi.fn(), openChat: vi.fn(), live: { current: null as ((payload: object) => void) | null } }));
vi.mock("@/app/actions/blueprint", () => ({ requestBlueprint: mocks.request, submitPlanFeedback: mocks.answer, startMonitoringRivals: mocks.watch }));
vi.mock("@/app/actions/feedback", () => ({ submitDraftFeedback: vi.fn() }));
vi.mock("@/components/chat-provider", () => ({ useChat: () => ({ openChat: mocks.openChat }) }));
vi.mock("@/lib/progress-color", async (original) => ({ ...(await original<object>()), holdAtComplete: async () => {} }));
vi.mock("next/link", () => ({ default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children) }));
vi.mock("next/navigation", () => {
  const router = { refresh: mocks.refresh };
  return { useRouter: () => router };
});
vi.mock("@/lib/supabase/client", () => {
  const channel = { on: (_type: string, _filter: object, heard: (payload: object) => void) => ((mocks.live.current = heard), channel), subscribe: () => channel };
  return { createClient: () => ({ channel: () => channel, removeChannel: vi.fn() }) };
});

const { BlueprintView } = await import("@/components/blueprint/blueprint-view");

const plan: LaunchPlan = {
  entry_price: { row: "r2", category: "Coffee", range: "$20.00 to $40.00", status: "light", rationale: "There is room here." },
  opening_offer: { type: "bundle", copy: "Two bags, one price.", rationale: "It raises the order." },
  difference: { gap: "Nobody dates the roast.", statement: "Roasted the day it ships." },
  first_test: { channel: "seo", hypothesis: "People search for roast dates.", steps: ["Write one page."] },
  own_products: [],
  confidence: "medium",
};
const made = report([
  rival("Acme", [...priced("Acme", [10, 20, 25, 160]), product("Travel mug", 25, { type: "Mugs" })], { storefront: storefront({ free_shipping: true, free_shipping_over: 50 }) }),
  rival("Euro", priced("Euro", [9]), { currency: "EUR" }),
  rival("New", [], { read: null, unread: "not_checked" }),
]);
const ready = (over: Partial<Blueprint> = {}) => ({ id: "b1", status: "ready", generated_at: "2026-12-28T10:00:00Z", report: made, plan: null, plan_feedback: null, ...over }) as Blueprint;

type Props = ComponentProps<typeof BlueprintView>;
const show = (over: Partial<Props> = {}) =>
  render(
    createElement(BlueprintView, {
      stage: "early_prelaunch", channels: ["seo"], competitors: [{ id: "a", name: "Acme", products: 12 }], building: false, failure: null, ready: null, drafts: [], ...over,
    }),
  );
const button = (name: RegExp) => screen.getByRole("button", { name });
const replies = (...frames: object[]) => new Response(frames.map((f) => JSON.stringify(f)).join("\n"), { status: 200 });
const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  mocks.request.mockResolvedValue({ blueprint: null, error: null, notice: null });
  mocks.answer.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("before a Blueprint", () => {
  it("sends an owner with no competitors to choose some, with nothing to press", () => {
    show({ competitors: [] });
    expect(screen.getByRole("link", { name: /find competitors/ }).getAttribute("href")).toBe("/store-setup");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("offers nothing to build until a check has finished", () => {
    show({ competitors: [{ id: "a", name: "Acme", products: null }] });
    expect(screen.getByText("No finished check yet")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("builds from any number of products, saying more would mean more", async () => {
    show();
    expect(screen.getByText(/You can build with any number/)).toBeTruthy();
    fireEvent.click(button(/Build my Blueprint/));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    expect(mocks.request).toHaveBeenCalledOnce();
  });

  it("shows why it could not start, or why the last one failed", async () => {
    show({ failure: "Run a check on one." });
    expect(screen.getByRole("alert").textContent).toBe("Run a check on one.");
    mocks.request.mockResolvedValue({ blueprint: null, error: "Today's limit is used up.", notice: null });
    fireEvent.click(button(/Build my Blueprint/));
    await screen.findByText("Today's limit is used up.");
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it("waits for the worker, and reads the page again when it is done", () => {
    show({ building: true });
    expect((button(/Building/) as HTMLButtonElement).disabled).toBe(true);
    mocks.live.current!({ new: { status: "ready" } });
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });
});

describe("the comparison", () => {
  it("says what it cannot tell before showing any figures", () => {
    show({ ready: ready() });
    const limits = screen.getByRole("heading", { name: "What this can't tell you" });
    const table = screen.getByRole("region", { name: "Offers and prices by store" });
    expect(limits.compareDocumentPosition(table) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText(/New has not been checked yet/)).toBeTruthy();
  });

  it("maps prices for stores in the same currency only, and marks what the owner does not sell", () => {
    show({ ready: ready() });
    const map = within(screen.getByRole("region", { name: "Where products sit by category and price" }));
    expect(map.getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Category and price", "How busy", "Acme", "New in 90 days"]);
    expect(map.getAllByText("Open").length).toBeGreaterThan(0);
    expect(map.getByText(/outside what you sell/)).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "Offers and prices by store" })).getAllByText("Another currency")).toHaveLength(1);
  });

  it("turns daily checks on only after saying which stores, how often and what it costs", async () => {
    mocks.watch.mockResolvedValue({ ok: true });
    show({ ready: ready() });
    fireEvent.click(button(/Start monitoring these stores/));
    expect(mocks.watch).not.toHaveBeenCalled();
    expect(screen.getByText(/Acme and Euro will be checked once a day.*uses your Apify credit/)).toBeTruthy();
    fireEvent.click(button(/Turn on daily checks/));
    expect(await screen.findByText(/Automatic checks are on/)).toBeTruthy();
    expect(mocks.watch).toHaveBeenCalledWith("b1");
  });

  it("can be left alone, and says when it did not work", async () => {
    mocks.watch.mockResolvedValue({ ok: false, error: "You no longer follow any of these stores." });
    show({ ready: ready() });
    fireEvent.click(button(/Start monitoring/));
    fireEvent.click(button(/Not now/));
    expect(mocks.watch).not.toHaveBeenCalled();
    fireEvent.click(button(/Start monitoring/));
    fireEvent.click(button(/Turn on/));
    expect((await screen.findByRole("alert")).textContent).toContain("no longer follow");
  });
});

describe("the plan", () => {
  it("costs nothing until it is asked for, then shows the range the comparison worked out", async () => {
    show({ ready: ready() });
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockResolvedValue(replies({ type: "step", label: "Reading" }, { type: "done", draft: { plan, plan_feedback: null } }));
    fireEvent.click(button(/Write my 30-day plan/));
    expect(await screen.findByText("Two bags, one price.")).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/launch-plan");
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ blueprintId: "b1" });
    expect(screen.getAllByText("$20.00 to $40.00").length).toBeGreaterThan(1);
  });

  it("shows a plain note when no plan passed the checks", async () => {
    show({ ready: ready() });
    fetchMock.mockResolvedValue(replies({ type: "fallback", note: { reason: "checks", what: "The comparison still stands.", checks: ["Look at the open range."] } }));
    fireEvent.click(button(/Write my 30-day plan/));
    expect(await screen.findByText("No plan this time")).toBeTruthy();
    expect(button(/Try again/)).toBeTruthy();
  });

  it("saves what the owner did with it", () => {
    show({ ready: ready({ plan }) });
    fireEvent.click(button(/I used it/));
    expect(mocks.answer).toHaveBeenCalledWith("b1", "implemented");
    expect(button(/Write another version/)).toBeTruthy();
  });

  it("opens a chat and a channel draft about this Blueprint", () => {
    show({ ready: ready({ plan }) });
    fireEvent.click(button(/Chat with AI/));
    expect(mocks.openChat).toHaveBeenCalledWith(expect.objectContaining({ blueprintId: "b1" }));
    fetchMock.mockReturnValue(new Promise(() => {}));
    fireEvent.click(button(/^Search engines/));
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ blueprintId: "b1", channel: "seo" });
  });

  it("speaks to a store that is already selling about what it has", () => {
    show({ stage: "early_live", ready: ready({ plan }) });
    expect(screen.getByText("Your next 30 days")).toBeTruthy();
    expect(screen.getByText("Price range to lead with")).toBeTruthy();
  });

  it("offers no plan when there are no prices to plan from", () => {
    show({ ready: ready({ report: { ...made, rows: [] } }) });
    expect(screen.queryByRole("button", { name: /30-day plan/ })).toBeNull();
    expect(screen.getByText(/a plan would be a guess/)).toBeTruthy();
  });
});
