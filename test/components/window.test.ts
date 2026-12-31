// @vitest-environment jsdom
import { createElement, type ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { Headline } from "@/components/ui/brand";
import { Broken } from "@/components/ui/broken";
import { Dialog } from "@/components/ui/dialog";

vi.mock("next/navigation", () => ({ usePathname: () => "/reports" }));

const { default: PageError } = await import("@/app/(app)/error");

beforeAll(() => {
  // jsdom has no windows of its own.
  HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
    this.open = false;
  };
});
afterEach(cleanup);

const words = (children: string) => render(createElement(Headline, null, children)).container.textContent;

describe("a heading", () => {
  it("ends in one full stop, and keeps a question a question", () => {
    expect(words("Every change, sorted")).toBe("Every change, sorted.");
    expect(words("Two rivals cut prices.")).toBe("Two rivals cut prices.");
    expect(words("Remove Harbour Roasters?")).toBe("Remove Harbour Roasters?");
  });
});

describe("a window", () => {
  // eslint-disable-next-line react/no-children-prop -- Dialog requires children, which createElement's third argument does not satisfy
  const open = (children: ReactNode, onClose = vi.fn()) => (render(createElement(Dialog, { label: "New store to watch", title: "Add a competitor", onClose, children })), onClose);

  it("says what it is, and closes from its own button", () => {
    const onClose = open("Inside");
    expect(screen.getByRole("dialog", { name: "Add a competitor" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("is ready to type in when it holds a form", () => {
    open(createElement("input", { "aria-label": "Name" }));
    expect(document.activeElement).toBe(screen.getByLabelText("Name"));
  });
});

describe("a page that could not load", () => {
  const error = new Error("permission denied for table alerts");

  it("offers another try and never shows what broke", () => {
    const retry = vi.fn();
    const { container } = render(createElement(PageError, { error, retry }));
    expect(container.textContent).not.toContain("permission denied");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("does the same when the menu around it is gone too", () => {
    const retry = vi.fn();
    render(createElement(Broken, { retry }));
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(retry).toHaveBeenCalledOnce();
    expect(screen.getByRole("link", { name: "Go to Overview" }).getAttribute("href")).toBe("/");
  });
});
