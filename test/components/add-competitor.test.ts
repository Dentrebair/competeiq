// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CompetitorRow } from "@/components/competitors/shared";

const actions = vi.hoisted(() => ({ add: vi.fn(), auto: vi.fn() }));
vi.mock("@/app/actions/competitors", () => ({
  addCompetitor: actions.add,
  setAutomaticChecks: actions.auto,
  setFacebookPage: vi.fn(),
  deleteCompetitor: vi.fn(),
  setCompetitorActive: vi.fn(),
  updateSignalConfig: vi.fn(),
  runCompetitorNow: vi.fn(),
  updateMonitoringScope: vi.fn(),
}));
vi.mock("@/app/actions/onboarding", () => ({ addSuggestedCompetitors: vi.fn(), dismissSuggestion: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));
vi.mock("@/lib/supabase/client", () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { createClient: () => ({ channel: () => channel, removeChannel: vi.fn() }) };
});

const { Monitoring } = await import("@/components/competitors/monitoring");

const added: CompetitorRow = {
  id: "c1",
  name: "Acme",
  domain: "acme.example",
  url: "https://acme.example",
  active: true,
  created_at: "2026-12-28T00:00:00Z",
  scope_mode: "count",
  scope_limit: 10,
  scope_handles: [],
  scope_version: 1,
  auto_check: false,
  facebook_page_url: null,
  configs: [],
  latest: null,
  latestRun: null,
  history: [],
  evidence: null,
};
const page = (competitors: CompetitorRow[]) =>
  createElement(Monitoring, { competitors, maxCompetitors: 2, pipelineLive: true, now: Date.UTC(2026, 11, 28) });

const products = () => screen.getByRole("combobox", { name: "Products to monitor" }) as HTMLSelectElement;
const fill = () => {
  fireEvent.click(screen.getByRole("button", { name: "Add a competitor" }));
  fireEvent.change(screen.getByPlaceholderText("Name"), { target: { value: "Acme" } });
  fireEvent.change(screen.getByPlaceholderText("https://store.com"), { target: { value: "https://acme.example" } });
  fireEvent.change(products(), { target: { value: "10" } });
};
const submit = () => fireEvent.click(screen.getByRole("button", { name: "Add and start first check" }));

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("the active signal total", () => {
  it("leaves out catalog changes unless the whole store is monitored, like the cards do", () => {
    const configs = (["sku_price_change", "catalog_change"] as const).map((signal_type) => ({
      competitor_id: "c1", signal_type, frequency_hours: 24, enabled: true, last_run_at: null, last_error: null,
    })) as unknown as CompetitorRow["configs"];
    const total = () => screen.getByText("Active signals").nextElementSibling?.textContent;

    const view = render(page([{ ...added, configs }]));
    expect(total()).toBe("1");
    view.rerender(page([{ ...added, configs, scope_mode: "whole_store", scope_limit: null }]));
    expect(total()).toBe("2");
  });
});

describe("automatic checks", () => {
  const configs = [
    { competitor_id: "c1", signal_type: "sku_price_change", frequency_hours: 3, enabled: true, last_run_at: null, last_error: null },
  ] as unknown as CompetitorRow["configs"];
  const manage = (over: Partial<CompetitorRow> = {}) => {
    render(page([{ ...added, configs, ...over }]));
    fireEvent.click(screen.getByRole("button", { name: "Manage monitoring" }));
    return screen.getByRole("switch", { name: "Automatic checks for Acme" }) as HTMLInputElement;
  };

  it("are off, say so on the card, and promise no schedule", () => {
    expect(manage().checked).toBe(false);
    expect(screen.getByText("Automatic checks off")).not.toBeNull();
    expect(screen.getByText("Off. This store is checked only when you press Run now.")).not.toBeNull();
    expect(screen.queryByText(/Next check in/)).toBeNull();
    expect(screen.queryByText(/Every 3h/)).toBeNull();
  });

  it("run daily once switched on, even for a signal stored as every 3 hours", async () => {
    actions.auto.mockResolvedValue({ ok: true, error: null, warning: null });
    fireEvent.click(manage());
    expect(actions.auto).toHaveBeenCalledWith("c1", true);
    expect(await screen.findByText(/^On: daily, at midnight UTC/)).not.toBeNull();
  });

  it("go back to off when the change could not be saved", async () => {
    actions.auto.mockResolvedValue({ ok: false, error: "Couldn't change automatic checks. Try again.", warning: null });
    const toggle = manage();
    fireEvent.click(toggle);
    expect(await screen.findByText("Couldn't change automatic checks. Try again.")).not.toBeNull();
    await waitFor(() => expect(toggle.checked).toBe(false));
  });
});

describe("adding a competitor by address", () => {
  it("sends the choice, and shows the first check starting on the new card", async () => {
    actions.add.mockResolvedValue({ ok: true, error: null, warning: null, startedId: "c1" });
    const view = render(page([]));
    fill();
    submit();

    await waitFor(() => expect(screen.getByRole("button", { name: "Add a competitor" })).not.toBeNull());
    expect((actions.add.mock.calls[0][1] as FormData).get("products")).toBe("10");

    view.rerender(page([added]));
    expect(screen.getByText("Starting the check…")).not.toBeNull();
    expect(screen.getByText(/^Up to 10 products/)).not.toBeNull();
  });

  it("keeps everything that was entered when the store is refused", async () => {
    actions.add.mockResolvedValue({ ok: false, error: "acme.example could not be reached.", warning: null });
    render(page([]));
    fill();
    submit();

    expect((await screen.findByRole("alert")).textContent).toBe("acme.example could not be reached.");
    expect(products().value).toBe("10");
    expect((screen.getByPlaceholderText("Name") as HTMLInputElement).value).toBe("Acme");
  });
});
