// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { CompetitorSuggestion } from "@/lib/types/database";

const actions = vi.hoisted(() => ({ add: vi.fn(), dismiss: vi.fn() }));
vi.mock("@/app/actions/onboarding", () => ({
  addSuggestedCompetitors: actions.add,
  dismissSuggestion: actions.dismiss,
}));
vi.mock("@/app/actions/competitors", () => ({ updateMonitoringScope: vi.fn() }));
vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: ReactNode }) => createElement("a", { href }, children),
}));

const { CompetitorPicker } = await import("@/components/store-setup/competitor-picker");

const evidence = { sampled: 50, pricedCount: 50, onSaleCount: 3, availabilityExposed: true };

function suggestion(id: string, over: Partial<CompetitorSuggestion> = {}): CompetitorSuggestion {
  return {
    id,
    domain: `${id}.example`,
    name: `Brand ${id}`,
    url: `https://${id}.example`,
    platform: "shopify",
    verified: true,
    evidence: { product_count: 100, price_min: 30, price_max: 140, currency: "USD" },
    rationale: "Sells similar wallets.",
    status: "suggested",
    match_score: 90,
    match_breakdown: [],
    compat: { status: "ok", reasons: [], evidence },
    created_at: "t",
    updated_at: "t",
    ...over,
  };
}

const onResolved = vi.fn();

function mount(props: Partial<ComponentProps<typeof CompetitorPicker>> = {}) {
  return render(
    createElement(CompetitorPicker, {
      suggestions: [suggestion("a", { match_score: 95 }), suggestion("b", { match_score: 88 })],
      rejected: [],
      belowThreshold: 0,
      hasSearched: true,
      openSlots: 2,
      onSearchAgain: () => {},
      onResolved,
      ...props,
    }),
  );
}

const competitorBox = (name: string) => screen.getByRole("checkbox", { name: new RegExp(`Brand ${name}`) });
const signalBox = (name: RegExp) => screen.getByRole("checkbox", { name });
const productsIn = (name: string) =>
  within(screen.getByRole("group", { name: `Brand ${name}` })).getByRole("combobox", { name: "Products to monitor" });
/** Select a competitor and say how many of its products to monitor. */
const choose = (name: string, products = "10") => {
  fireEvent.click(competitorBox(name));
  fireEvent.change(productsIn(name), { target: { value: products } });
};
const TEN = { choice: "10", custom: "", links: "" };
const addButton = () => screen.getByRole("button", { name: /^(Add|Adding)/ });

beforeEach(() => {
  vi.clearAllMocks();
  actions.add.mockResolvedValue({ ok: true, results: [] });
  actions.dismiss.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("picking competitors", () => {
  it("stops at the free slots left, and frees them up when one is unticked", () => {
    mount({ openSlots: 1 });

    fireEvent.click(competitorBox("a"));
    expect((competitorBox("a") as HTMLInputElement).checked).toBe(true);
    expect((competitorBox("b") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("1 of 1 selected")).not.toBeNull();

    fireEvent.click(competitorBox("a"));
    expect((competitorBox("b") as HTMLInputElement).disabled).toBe(false);
    expect(screen.getByText("0 of 1 selected")).not.toBeNull();
  });

  it("lets nothing be selected, and says why, when no slot is free", () => {
    mount({ openSlots: 0 });

    expect(screen.getByText("Brand a")).not.toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText(/as many competitors as you can/)).not.toBeNull();
    expect(screen.getByRole("link", { name: "Remove one" }).getAttribute("href")).toBe("/competitors");
  });

  it("shows nothing to configure until something is selected", () => {
    mount();
    expect(screen.queryByText("What should we monitor?")).toBeNull();
    fireEvent.click(competitorBox("a"));
    expect(screen.getByText("What should we monitor?")).not.toBeNull();
  });
});

describe("choosing signals", () => {
  it("ticks every signal the store can deliver, and offers the others only as coming soon", () => {
    mount();
    fireEvent.click(competitorBox("a"));

    for (const label of [/Price change/, /Catalog change/, /Promotion/, /Inventory status/]) {
      expect((signalBox(label) as HTMLInputElement).checked).toBe(true);
    }
    expect(screen.getByText(/Coming soon:/).textContent).toContain("Ad creative");
  });

  it("will not offer a signal the store does not publish, and says so", () => {
    mount({
      suggestions: [suggestion("a", { compat: { status: "ok", reasons: [], evidence: { ...evidence, availabilityExposed: false } } })],
    });
    fireEvent.click(competitorBox("a"));

    expect((signalBox(/Inventory status/) as HTMLInputElement).disabled).toBe(true);
    expect((signalBox(/Inventory status/) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByText("This store does not publish stock status")).not.toBeNull();
  });

  it("will not add a competitor with every signal switched off", () => {
    mount();
    choose("a");
    for (const label of [/Price change/, /Catalog change/, /Promotion/, /Inventory status/]) fireEvent.click(signalBox(label));

    expect(screen.getByText("Choose at least one signal for Brand a.")).not.toBeNull();
    expect((addButton() as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(signalBox(/Promotion/));
    expect((addButton() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("choosing how many products", () => {
  it("offers catalog changes only with the whole store, and does not count them otherwise", () => {
    mount();
    choose("a", "whole_store");
    expect((signalBox(/Catalog change/) as HTMLInputElement).disabled).toBe(false);

    fireEvent.change(productsIn("a"), { target: { value: "10" } });
    expect((signalBox(/Catalog change/) as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText("New and removed products are only reported for the whole store")).not.toBeNull();

    for (const label of [/Price change/, /Promotion/, /Inventory status/]) fireEvent.click(signalBox(label));
    expect((addButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("chooses nothing in advance, and will not add until the owner has", () => {
    mount();
    fireEvent.click(competitorBox("a"));

    expect((productsIn("a") as HTMLSelectElement).value).toBe("");
    expect((addButton() as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/We'll only know how many products this store has after the first check/)).not.toBeNull();

    fireEvent.change(productsIn("a"), { target: { value: "1" } });
    expect((addButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("does not quote a product count before a check has read the store", () => {
    mount();
    expect(screen.queryByText(/100 products/)).toBeNull();
  });

  it("wants a number for a custom choice, within the limit", () => {
    mount();
    choose("a", "custom");
    expect((addButton() as HTMLButtonElement).disabled).toBe(true);
    const box = screen.getByRole("spinbutton", { name: "Number of products" });

    fireEvent.change(box, { target: { value: "501" } });
    expect(screen.getByRole("alert").textContent).toBe("Enter a whole number from 1 to 500.");

    fireEvent.change(box, { target: { value: "37" } });
    expect((addButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("takes product links from that store only", () => {
    mount();
    choose("a", "specific");
    const box = screen.getByRole("textbox", { name: "Product links" });

    fireEvent.change(box, { target: { value: "https://elsewhere.example/products/tee" } });
    expect(screen.getByRole("alert").textContent).toMatch(/not a product link on a\.example/);

    fireEvent.change(box, { target: { value: "https://a.example/products/tee" } });
    expect((addButton() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("adding", () => {
  it("sends exactly what was ticked, and reports the competitor added", async () => {
    actions.add.mockResolvedValue({ ok: true, results: [{ id: "a", ok: true }] });
    mount();
    choose("a", "whole_store");
    fireEvent.click(signalBox(/Catalog change/));
    fireEvent.click(addButton());

    await waitFor(() => expect(onResolved).toHaveBeenCalledWith(["a"], "added"));
    expect(actions.add).toHaveBeenCalledWith([
      { id: "a", signals: ["sku_price_change", "promo_discount", "inventory_status"], products: { ...TEN, choice: "whole_store" } },
    ]);
    expect(screen.getByText("Added Brand a.")).not.toBeNull();
  });

  it("adds several at once, each with its own signals", async () => {
    actions.add.mockResolvedValue({ ok: true, results: [{ id: "a", ok: true }, { id: "b", ok: true }] });
    mount();
    choose("a");
    choose("b");
    const groupB = screen.getByRole("group", { name: "Brand b" });
    fireEvent.click(within(groupB).getByRole("checkbox", { name: /Promotion/ }));
    fireEvent.click(addButton());

    await waitFor(() => expect(onResolved).toHaveBeenCalledWith(["a", "b"], "added"));
    expect(actions.add).toHaveBeenCalledWith([
      { id: "a", signals: ["sku_price_change", "catalog_change", "promo_discount", "inventory_status"], products: TEN },
      { id: "b", signals: ["sku_price_change", "catalog_change", "inventory_status"], products: TEN },
    ]);
  });

  it("shows the refusal when the whole add is refused (the free tier), and adds nothing", async () => {
    actions.add.mockResolvedValue({ ok: false, error: "You can add 1 more competitor.", results: [] });
    mount();
    choose("a");
    fireEvent.click(addButton());

    expect((await screen.findByRole("alert")).textContent).toContain("You can add 1 more competitor.");
    expect(onResolved).not.toHaveBeenCalled();
  });

  it("keeps a competitor that failed to add selected, with its own error, while the others go through", async () => {
    actions.add.mockResolvedValue({
      ok: false,
      results: [{ id: "a", ok: true }, { id: "b", ok: false, error: "That store has since put up a password page." }],
    });
    mount();
    choose("a");
    choose("b");
    fireEvent.click(addButton());

    await waitFor(() => expect(onResolved).toHaveBeenCalledWith(["a"], "added"));
    expect(await screen.findByText("That store has since put up a password page.")).not.toBeNull();
    expect((competitorBox("b") as HTMLInputElement).checked).toBe(true);
  });
});

describe("dismissing", () => {
  it("removes a suggestion the operator does not want, and never re-offers it", async () => {
    mount();
    fireEvent.click(within(competitorBox("a").closest("li") as HTMLElement).getByRole("button", { name: "Not a competitor" }));

    await waitFor(() => expect(onResolved).toHaveBeenCalledWith(["a"], "dismissed"));
    expect(actions.dismiss).toHaveBeenCalledWith("a");
  });

  it("deselects a suggestion that is dismissed while selected", async () => {
    mount();
    fireEvent.click(competitorBox("a"));
    expect(screen.getByText("1 of 2 selected")).not.toBeNull();
    fireEvent.click(within(competitorBox("a").closest("li") as HTMLElement).getByRole("button", { name: "Not a competitor" }));

    await waitFor(() => expect(screen.getByText("0 of 2 selected")).not.toBeNull());
  });

  it("says so when dismissing fails, and leaves the suggestion where it is", async () => {
    actions.dismiss.mockResolvedValue({ ok: false, error: "Could not reach the database." });
    mount();
    fireEvent.click(within(competitorBox("a").closest("li") as HTMLElement).getByRole("button", { name: "Not a competitor" }));

    expect(await screen.findByText("Could not reach the database.")).not.toBeNull();
    expect(onResolved).not.toHaveBeenCalled();
  });
});
