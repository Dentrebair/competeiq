import { afterEach, describe, expect, it, vi } from "vitest";

import { describeError, logError } from "@/worker/log";

afterEach(() => vi.restoreAllMocks());

describe("describeError", () => {
  it("reads an ordinary error", () => {
    expect(describeError(new Error("connection refused"))).toBe("connection refused");
  });

  it("falls back to the name when an error has no message", () => {
    expect(describeError(new TypeError(""))).toBe("TypeError");
  });

  it("lists the causes of an AggregateError, whose own message is usually empty", () => {
    const error = new AggregateError([new Error("ECONNREFUSED 10.0.0.1:5432"), new Error("ETIMEDOUT")], "");
    expect(describeError(error)).toBe("ECONNREFUSED 10.0.0.1:5432; ETIMEDOUT");
    expect(describeError(new AggregateError([new Error("a")], "pool failed"))).toBe("pool failed (a)");
  });

  it("reads a plain object that merely carries a message, and serialises one that does not", () => {
    expect(describeError({ message: "terminating connection due to administrator command" })).toBe(
      "terminating connection due to administrator command",
    );
    expect(describeError({ code: "57P01", severity: "FATAL" })).toBe('{"code":"57P01","severity":"FATAL"}');
  });

  it("never produces [object Object]", () => {
    for (const value of [{}, { a: 1 }, [], [1], null, undefined, "plain", 7]) {
      expect(describeError(value)).not.toContain("[object Object]");
    }
  });
});

describe("logError", () => {
  it("writes one JSON line with the readable reason and any extra fields", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});

    logError("queue_error", { code: "57P01" }, { runId: "r1" });

    const line = JSON.parse(spy.mock.calls[0][0] as string);
    expect(line).toMatchObject({ event: "queue_error", error: '{"code":"57P01"}', runId: "r1" });
  });
});
