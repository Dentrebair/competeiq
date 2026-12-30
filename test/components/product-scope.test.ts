// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Competitor, ScrapeRun } from "@/lib/types/database";

const actions = vi.hoisted(() => ({ update: vi.fn() }));
vi.mock("@/app/actions/competitors", () => ({ updateMonitoringScope: actions.update }));

const { ProductScopeEditor, ProductScopeStatus } = await import("@/components/competitors/product-scope");

const competitor = (over: Partial<Competitor> = {}): Competitor => ({
  id: "c1",
  name: "Acme",
  domain: "acme.example",
  url: "https://acme.example",
  active: true,
  created_at: "t",
  scope_mode: "count",
  scope_limit: 100,
  scope_handles: [],
  scope_version: 2,
  auto_check: false,
  facebook_page_url: null,
  ...over,
});
const run = (version: number, monitoring: number | null) =>
  ({
    scope: { mode: "count", version, chosen: 100, handles: [], read_by: "catalogue", read_limit: 100 },
    collected: monitoring === null ? null : { scope: { mode: "count", chosen: 100, monitoring, may_have_more: false, missing: 0 } },
  }) as unknown as ScrapeRun;

beforeEach(() => vi.clearAllMocks());
afterEach(cleanup);

describe("the line on the card", () => {
  const text = (latest: ScrapeRun | null, over: Partial<Competitor> = {}) =>
    render(createElement("p", null, createElement(ProductScopeStatus, { competitor: competitor(over), run: latest }))).container.textContent;

  it("gives only the choice before the first check", () => {
    expect(text(null)).toBe("Up to 100 products. We'll know how many it has after the first check.");
  });

  it("gives the real number once a check has finished", () => {
    expect(text(run(2, 64))).toBe("You chose 100. We found 64 products and are monitoring all 64.");
  });

  it("does not pass off the last check's number as the answer to a newer choice", () => {
    expect(text(run(1, 64), { scope_limit: 250 })).toBe("Up to 250 products. This applies from the next check.");
  });
});

describe("changing the choice", () => {
  const open = (over: Partial<Competitor> = {}) =>
    render(createElement(ProductScopeEditor, { competitor: competitor(over), onSaved: vi.fn() }));
  const select = () => screen.getByRole("combobox", { name: "Products to monitor" }) as HTMLSelectElement;

  it("starts from the saved choice and saves a new one", async () => {
    actions.update.mockResolvedValue({ ok: true, error: null, warning: null });
    open();
    expect(select().value).toBe("100");

    fireEvent.change(select(), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(await screen.findByText("Saved. This applies from the next check.")).not.toBeNull();
    expect(actions.update).toHaveBeenCalledWith("c1", { choice: "25", custom: "", links: "" });
  });

  it("offers a fresh pick for the same number, and nothing to save for the same whole store", () => {
    open();
    expect((screen.getByRole("button", { name: "Pick the newest again" }) as HTMLButtonElement).disabled).toBe(false);
    cleanup();
    open({ scope_mode: "whole_store", scope_limit: null });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("shows why a choice was refused and does not claim it was saved", async () => {
    actions.update.mockResolvedValue({ ok: false, error: "Couldn't save that choice. Try again.", warning: null });
    open();
    fireEvent.change(select(), { target: { value: "25" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("Couldn't save that choice. Try again."));
    expect(screen.queryByText(/^Saved/)).toBeNull();
  });
});
