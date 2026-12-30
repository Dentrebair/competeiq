import { describe, expect, it } from "vitest";

import { safeNext } from "@/lib/safe-next";

describe("where to go after signing in", () => {
  it.each(["/", "/alerts", "/alerts?alert=5&channel=email", "/reports#briefs"])("keeps %s", (path) => expect(safeNext(path)).toBe(path));

  it.each([
    ["another site", "https://evil.example/login"],
    ["one without its protocol", "//evil.example"],
    ["a backslash, which browsers read as a slash", "/\\evil.example"],
    ["a tab in the middle, which browsers drop", "/\t/evil.example"],
    ["a line break in the middle", "/\n/evil.example"],
    ["dots that disappear when it is read", "/.//evil.example"],
    ["climbing out", "/a/..//evil.example"],
    ["a script", "javascript:alert(1)"],
    ["nothing", undefined],
    ["several at once", ["/alerts", "/pricing"]],
  ])("refuses %s", (_what, value) => expect(safeNext(value)).toBe("/"));

  it("is still safe when read a second time, as a browser does with a redirect", () => {
    for (const value of ["/.//evil.example", "/x/..//evil.example", "/%2F/evil.example", "/./\\evil.example"]) {
      expect(new URL(safeNext(value), "https://app.example").origin).toBe("https://app.example");
    }
  });
});
