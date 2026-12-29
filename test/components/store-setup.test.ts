// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { BrandProfile } from "@/lib/types/database";

const mocks = vi.hoisted(() => ({ save: vi.fn(), list: vi.fn(), start: vi.fn() }));
vi.mock("@/app/actions/onboarding", () => ({
  saveMerchantProfile: mocks.save,
  listOwnProducts: mocks.list,
  readStoreDraft: vi.fn(),
  saveBrandProfile: vi.fn(),
  saveBusinessContext: vi.fn(),
  addSuggestedCompetitors: vi.fn(),
  dismissSuggestion: vi.fn(),
}));
vi.mock("@/components/discovery/use-discovery", () => ({
  useDiscovery: () => ({
    state: { status: "idle", suggestions: [], rejected: [], belowThreshold: 0, strongMatches: 0, hasSearched: false, error: null },
    start: mocks.start,
    stop: vi.fn(),
    remove: vi.fn(),
  }),
}));

const { StoreSetup } = await import("@/components/store-setup/store-setup");

const mount = (profile: Partial<BrandProfile> | null = null) =>
  render(createElement(StoreSetup, { profile: profile as BrandProfile | null, openSlots: 2 }));
const saved = (over: Partial<BrandProfile> = {}) => ({
  url: "https://mine.example", stage: null, active_channels: [], hero_products: [], ...over,
});
const stage = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
const answer = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const find = () => screen.getByRole("button", { name: "Find competitors" }) as HTMLButtonElement;
const saveAnswers = () => fireEvent.click(screen.getByRole("button", { name: "Save answers" }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.save.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe("the first question", () => {
  it("chooses nothing for the owner and holds the rest back until they answer", () => {
    mount();
    expect(screen.getAllByRole("radio").some((radio) => (radio as HTMLInputElement).checked)).toBe(false);
    expect(screen.queryByRole("button", { name: "Find competitors" })).toBeNull();
  });

  it("asks a store that is selling for its address, and one that is not for its idea", () => {
    mount();
    stage(/Not selling yet/);
    expect(screen.queryByLabelText("Your store URL")).toBeNull();
    expect(screen.queryByText(/Your main products/)).toBeNull();
    expect(screen.getByLabelText("What do you plan to sell?")).not.toBeNull();

    stage(/under \$1M/);
    expect(screen.getByLabelText("Your store URL")).not.toBeNull();
    expect(screen.getByText("Your main products (optional)")).not.toBeNull();
    expect(find().disabled).toBe(true);
  });

  it("asks for the goal again when the one chosen does not fit the new stage", () => {
    mount();
    stage(/Not selling yet/);
    answer("What is your main goal for the next 90 days?", "validate_offer");
    stage(/\$1M a year or more/);
    expect((screen.getByLabelText("What is your main goal for the next 90 days?") as HTMLSelectElement).value).toBe("");
  });
});

describe("saving", () => {
  it("lets a business with no store search once its answers are saved", async () => {
    mount();
    stage(/Not selling yet/);
    expect(find().disabled).toBe(true);
    answer("What do you plan to sell?", "Cold brew");
    answer("How do you feel about discounts?", "bundle_preferred");
    answer("What is your main goal for the next 90 days?", "validate_offer");
    saveAnswers();

    await screen.findByText(/^Saved\./);
    expect(mocks.save.mock.calls[0][0]).toMatchObject({ stage: "early_prelaunch", target_niche: "Cold brew", hero_products: [] });
    fireEvent.click(find());
    expect(mocks.start).toHaveBeenCalledWith({ mode: "profile" });
  });

  it("does not search from a description while the store is still saved as selling", () => {
    mount(saved({ stage: "growth" }));
    stage(/Not selling yet/);
    fireEvent.change(screen.getByLabelText("Describe your idea (optional)"), { target: { value: "Cold brew for offices" } });
    expect(find().disabled).toBe(true);
  });

  it("shows why it was refused", async () => {
    mocks.save.mockResolvedValue({ ok: false, error: "Choose at least one main product." });
    mount(saved({ stage: "growth", pricing_posture: "never_discount", priority_90d: "protect_margin" }));
    saveAnswers();
    expect((await screen.findByRole("alert")).textContent).toBe("Choose at least one main product.");
  });
});

describe("main products", () => {
  const products = [
    { title: "Dark Roast", handle: "dark-roast", price: 20, category: "Coffee" },
    { title: "Cold Brew", handle: "cold-brew", price: null, category: null },
  ];
  const open = async (mayHaveMore: boolean) => {
    mocks.list.mockResolvedValue({ ok: true, products, mayHaveMore });
    mount(saved({ stage: "growth", pricing_posture: "never_discount", priority_90d: "protect_margin", active_channels: ["seo"], currency: "USD" }));
    expect(mocks.list).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Choose from my store" }));
    await screen.findByLabelText("Search your products");
  };

  it("reads the store only when asked, and sends what was chosen and typed", async () => {
    await open(false);
    expect(screen.getByText("We read 2 products from your store.")).not.toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: /Dark Roast/ }));
    fireEvent.change(screen.getByLabelText("Margin on Dark Roast"), { target: { value: "high" } });
    fireEvent.change(screen.getByLabelText("Product name"), { target: { value: "Gift Box" } });
    fireEvent.change(screen.getByLabelText("Price"), { target: { value: "45.5" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    saveAnswers();

    await screen.findByText(/^Saved\./);
    expect(mocks.save.mock.calls[0][0].hero_products).toEqual([
      { title: "Dark Roast", handle: "dark-roast", price: 20, category: "Coffee", margin_tier: "high" },
      { title: "Gift Box", handle: null, price: 45.5, category: null, margin_tier: null },
    ]);
  });

  it("does not present a partial list as the whole store", async () => {
    await open(true);
    expect(screen.getByText(/Your store may have more/)).not.toBeNull();
  });

  it("removes a product that was chosen", async () => {
    await open(false);
    fireEvent.click(screen.getByRole("checkbox", { name: /Cold Brew/ }));
    fireEvent.click(screen.getByRole("button", { name: "Remove Cold Brew" }));
    expect((within(document.body).getByRole("checkbox", { name: /Cold Brew/ }) as HTMLInputElement).checked).toBe(false);
  });
});
