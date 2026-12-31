// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const noteAction = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("@/app/actions/follow-ups", () => ({ noteAction }));

import { ProfitCheck } from "@/components/alerts/profit-check";
import { ProfitCalculator } from "@/components/calculator/calculator";
import { LinkedCalculator } from "@/components/calculator/linked-calculator";
import { Fold } from "@/components/ui/fold";
import { NO_COSTS } from "@/lib/merchant-profile";

const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const text = () => document.body.textContent ?? "";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
  noteAction.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("the calculator", () => {
  it("says nothing until it knows the price and both costs, and never calls an empty cost free", () => {
    render(createElement(ProfitCalculator, {}));
    type("Your price", "40");
    type("Cost to make or buy", "17");
    expect(text()).toContain("Fill in your price and two costs.");
    type("Shipping and fees", "6");
    expect(text()).toContain("Profit drops from $17.00 to $9.00 an order. You'd need 89% more orders to earn the same.");
    expect(text()).toContain("before ad spend");
  });

  it("weighs free shipping as well, once it knows what is charged today", () => {
    render(createElement(ProfitCalculator, { start: { price: 40, currency: "USD" }, costs: { ...NO_COSTS, unit_cost: 17, order_cost: 6 } }));
    fireEvent.click(screen.getByText("Free shipping"));
    expect(text()).toContain("Add what you charge for shipping today");
    type("Shipping you charge", "5");
    expect(text()).toContain("Free shipping costs you $5.00 an order, $3.00 less than matching.");
    expect(text()).toContain("Ship it free");
    expect(text()).not.toContain("Sell a 2-pack");
  });

  it("follows the owner's own bundle price and limits", () => {
    render(createElement(ProfitCalculator, { start: { price: 30, currency: "USD" }, costs: { ...NO_COSTS, unit_cost: 7, order_cost: 6, extra_item_cost: 1 } }));
    type("Bundle price", "50");
    expect(text()).toContain("$29.00");
    type("Lowest price you'd accept", "29");
    expect(text()).toContain("Matching breaks your limit");
  });

  it("sends nothing anywhere while it is being used", () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    render(createElement(ProfitCalculator, {}));
    type("Your price", "40");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the calculator on an alert", () => {
  const alert = { id: 7, competitor_name: "Peak Roast", event: "promotion", signal_type: "promo_discount", product_title: "House Blend", previous_price: 20, current_price: 16, delta_pct: -20, currency: "USD", matched_product: "Morning Ritual", facts: {} };
  const profile = { currency: "USD", pricing_posture: "bundle_preferred", hero_products: [{ title: "Morning Ritual", handle: null, price: 40, category: null, margin_tier: null, costs: { ...NO_COSTS, unit_cost: 17, order_cost: 6 } }] };
  const check = (over = {}, owner: unknown = profile) => render(createElement(ProfitCheck, { alert: { ...alert, ...over }, profile: owner } as never));

  it("gives the answer in one line, then opens filled in and counts as using the alert", () => {
    check();
    expect(text()).toContain("Matching 20% takes your profit on Morning Ritual from $17.00 to $9.00 an order.");
    fireEvent.click(screen.getByRole("button", { name: "Check my profit" }));
    expect((screen.getByLabelText("Your price") as HTMLInputElement).value).toBe("40");
    expect(text()).toContain("$20.00 to $16.00, 20% off.");
    expect(noteAction).toHaveBeenCalledWith(7, "open_calculator");
  });
  it("only asks the question when it does not know the costs", () => {
    check({}, null);
    expect(text()).toContain("Should you match 20% off? See what it would leave you.");
  });
  it("is not there when nothing got cheaper", () => {
    check({ event: "sold_out", delta_pct: null });
    expect(text()).toBe("");
  });
});

describe("a calculator link from a message", () => {
  const open = async (hash: string, reply: () => Promise<unknown>) => {
    window.history.replaceState(null, "", `/calculator${hash}`);
    const fetch = vi.fn(reply);
    vi.stubGlobal("fetch", fetch);
    render(createElement(LinkedCalculator));
    return fetch;
  };
  it("fills in their sale, and takes the link out of the address bar", async () => {
    const fetch = await open("#tok.en", async () => ({ ok: true, json: async () => ({ start: { rival: "Peak Roast", cut: 25, product: "Morning Ritual", price: 40, currency: "USD" } }) }));
    await waitFor(() => expect(text()).toContain("Peak Roast"));
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe("");
    expect((screen.getByLabelText("Cost to make or buy") as HTMLInputElement).value).toBe("");
  });
  it("is still a working calculator when the link has run out, or there was none", async () => {
    await open("#old", async () => ({ ok: false, json: async () => ({ error: "gone" }) }));
    expect(screen.getByLabelText("Your price")).toBeTruthy();
    cleanup();
    const fetch = await open("", async () => ({ ok: true, json: async () => ({}) }));
    expect(screen.getByLabelText("Your price")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("a fold inside an open fold shows its own state", () => {
  const { container } = render(createElement(Fold, { title: "Outer", defaultOpen: true } as never, createElement(Fold, { title: "Inner" } as never, "x")));
  // The sign asks the nearest fold. `group-open` would ask any fold around it.
  expect(container.innerHTML).not.toContain("group-open");
  expect(container.querySelectorAll("details > summary path[class*='details[open]>summary']")).toHaveLength(2);
});
