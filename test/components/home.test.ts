// @vitest-environment jsdom
import { createElement } from "react";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ asked: [] as unknown[], answer: { data: true, error: null } as { data: boolean | null; error: { message: string } | null } }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: object) => {
      db.asked.push([name, args]);
      return db.answer;
    },
  }),
}));

const { requestAccess } = await import("@/app/actions/access");
const { default: HomePage } = await import("@/app/welcome/page");
const { EXAMPLES } = await import("@/components/home/examples");

beforeEach(() => {
  db.asked = [];
  db.answer = { data: true, error: null };
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(cleanup);

const EMPTY = { error: null, sentTo: null, email: "", store: "" };
const send = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return requestAccess(EMPTY, form);
};

describe("asking for access", () => {
  it("saves who asked, tidied, and says where the answer will go", async () => {
    expect(await send({ email: " founder@brand.example ", store: " brand.example " })).toMatchObject({ error: null, sentTo: "founder@brand.example" });
    expect(db.asked).toEqual([["request_access", { p_email: "founder@brand.example", p_store: "brand.example" }]]);
  });

  it("does not need a store", async () => {
    await send({ email: "founder@brand.example" });
    expect(db.asked).toEqual([["request_access", { p_email: "founder@brand.example", p_store: null }]]);
  });

  it.each(["", "founder", "founder@brand", "a b@brand.example", `${"a".repeat(250)}@brand.example`])("refuses %j before asking the database, and keeps what was typed", async (email) => {
    const state = await send({ email, store: "brand.example" });
    expect(state.error).toContain("email address");
    expect(state).toMatchObject({ sentTo: null, email, store: "brand.example" });
    expect(db.asked).toEqual([]);
  });

  it("saves nothing from a program that fills in every box, and does not let on", async () => {
    expect((await send({ email: "bot@spam.example", leave_empty: "x" })).sentTo).toBe("bot@spam.example");
    expect(db.asked).toEqual([]);
  });

  it("never shows a visitor what went wrong inside", async () => {
    db.answer = { data: null, error: { message: "permission denied for function request_access" } };
    const { error, sentTo } = await send({ email: "founder@brand.example" });
    expect(error).toBe("That didn't send. Try again in a few minutes.");
    expect(sentTo).toBeNull();
  });

  it("says so when the day is full", async () => {
    db.answer = { data: false, error: null };
    expect((await send({ email: "founder@brand.example" })).error).toContain("tomorrow");
  });
});

describe("the homepage", () => {
  it("opens another change when it is picked", () => {
    render(createElement(HomePage));
    const [first, second] = EXAMPLES;
    const reading = screen.getByLabelText("The change you picked");
    expect(reading.textContent).toContain(first.next);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(second.title) }));
    expect(reading.textContent).toContain(second.next);
    expect(reading.textContent).not.toContain(first.next);
  });

  it("says its stores are made up", () => {
    const { container } = render(createElement(HomePage));
    expect(container.textContent).toContain("Made-up store");
  });

  it("has a target on the page for every link to a part of it, and otherwise only leads to pages that need no login", () => {
    const { container } = render(createElement(HomePage));
    for (const link of container.querySelectorAll("a")) {
      const href = link.getAttribute("href")!;
      if (href.startsWith("#")) expect(container.querySelector(href), href).toBeTruthy();
      else expect(["/", "/login", "/calculator"]).toContain(href);
    }
  });

  it("thanks whoever asked, in place of the form", async () => {
    render(createElement(HomePage));
    fireEvent.change(screen.getByLabelText("Your email"), { target: { value: "founder@brand.example" } });
    fireEvent.click(screen.getByRole("button", { name: "Request access" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("founder@brand.example"));
    expect(screen.queryByLabelText("Your email")).toBeNull();
  });
});
