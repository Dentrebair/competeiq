import { afterEach, describe, expect, it, vi } from "vitest";

import { friendlyMessage, userError } from "@/lib/user-messages";

afterEach(() => vi.restoreAllMocks());

describe("friendlyMessage", () => {
  it.each([
    ["permission denied for table alert_analyses", "You don't have permission to do that."],
    ['new row violates row-level security policy for table "x"', "You don't have permission to do that."],
    ['duplicate key value violates unique constraint "x"', "That already exists."],
    ["JWT expired", "Your session expired. Sign in again."],
    ["TypeError: fetch failed", "Couldn't reach the service. Try again in a moment."],
    ["connect ETIMEDOUT 1.2.3.4:5432", "Couldn't reach the service. Try again in a moment."],
  ])("%s", (raw, expected) => {
    expect(friendlyMessage(raw, "fallback")).toBe(expected);
  });

  it("uses the fallback for anything unrecognised, and for non-strings", () => {
    expect(friendlyMessage("column foo does not exist", "Try again.")).toBe("Try again.");
    expect(friendlyMessage(undefined, "Try again.")).toBe("Try again.");
    expect(friendlyMessage(new Error("permission denied"), "x")).toBe("You don't have permission to do that.");
  });
});

describe("userError", () => {
  it("logs the raw error with its context and returns only the friendly message", () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const message = userError("save_failed", "column foo does not exist", "Couldn't save. Try again.", { id: 7 });
    expect(message).toBe("Couldn't save. Try again.");
    expect(JSON.parse(log.mock.calls[0][0] as string)).toEqual({ event: "save_failed", id: 7, error: "column foo does not exist" });
  });
});
