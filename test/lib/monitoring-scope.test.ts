import { describe, expect, it } from "vitest";

import {
  checkScopeInput,
  describeChoice,
  describeScopeResult,
  scopeChanges,
  scopeToColumns,
  scopeToInput,
  type MonitoringScope,
  type ScopeInput,
  type ScopeResult,
} from "@/lib/monitoring-scope";

const input = (over: Partial<ScopeInput>): ScopeInput => ({ choice: "", custom: "", links: "", ...over });
const check = (over: Partial<ScopeInput>) => checkScopeInput(input(over), "acme.example");

describe("checkScopeInput", () => {
  it.each([
    ["1", { mode: "count", limit: 1 }],
    ["250", { mode: "count", limit: 250 }],
    ["whole_store", { mode: "whole_store" }],
  ])("reads the listed choice %s", (choice, scope) => {
    expect(check({ choice })).toEqual({ ok: true, scope });
  });

  it.each(["", "0", "501", "2.5", "-3", "ten", "1e2"])("refuses a custom number of %j", (custom) => {
    expect(check({ choice: "custom", custom }).ok).toBe(false);
  });

  it("asks for a choice rather than assuming one", () => {
    expect(check({})).toEqual({ ok: false, error: "Choose how many products to monitor." });
  });

  it("reads product links in the forms a browser gives them, once each", () => {
    const links = [
      "https://acme.example/products/tee",
      "https://www.acme.example/collections/new/products/mug?variant=1",
      "acme.example/en-gb/products/caf%C3%A9/",
      "https://acme.example/products/TEE#reviews",
    ].join("\n");
    expect(check({ choice: "specific", links })).toEqual({
      ok: true,
      scope: { mode: "specific", handles: ["tee", "mug", "caf%C3%A9"] },
    });
  });

  it.each([
    ["another store", "https://other.example/products/tee"],
    ["a look-alike address", "https://acme.example.evil.example/products/tee"],
    ["a page that is not a product", "https://acme.example/collections/all"],
  ])("refuses a link to %s, naming it", (_label, links) => {
    const result = check({ choice: "specific", links });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining(links) });
  });

  it("refuses no links, and more than one run can read", () => {
    expect(check({ choice: "specific", links: " \n " }).ok).toBe(false);
    const many = Array.from({ length: 26 }, (_, i) => `acme.example/products/p${i}`).join(" ");
    expect(check({ choice: "specific", links: many })).toMatchObject({ ok: false, error: expect.stringContaining("26") });
  });
});

describe("saving and editing a choice", () => {
  const scopes: MonitoringScope[] = [
    { mode: "count", limit: 10 },
    { mode: "count", limit: 37 },
    { mode: "whole_store" },
    { mode: "specific", handles: ["tee", "mug"] },
  ];

  it.each(scopes)("survives being stored and opened for editing: %j", (scope) => {
    const edited = scopeToInput(scopeToColumns(scope), "https://acme.example/collections/all");
    expect(checkScopeInput(edited, "acme.example")).toEqual({ ok: true, scope });
  });

  it("lets the same number be saved again, which picks the newest products afresh", () => {
    expect(scopeChanges(scopeToColumns(scopes[0]), scopes[0])).toBe(true);
  });

  it("treats the same store or the same links as no change, so nothing is re-picked by accident", () => {
    expect(scopeChanges(scopeToColumns(scopes[2]), scopes[2])).toBe(false);
    expect(scopeChanges(scopeToColumns(scopes[3]), { mode: "specific", handles: ["MUG", "tee"] })).toBe(false);
    expect(scopeChanges(scopeToColumns(scopes[3]), { mode: "specific", handles: ["tee"] })).toBe(true);
  });
});

describe("what the card says", () => {
  const result = (over: Partial<ScopeResult>): ScopeResult => ({
    mode: "count",
    chosen: 100,
    monitoring: 100,
    may_have_more: true,
    missing: 0,
    ...over,
  });

  it.each([
    [{ monitoring: 64, may_have_more: false }, "You chose 100. We found 64 products and are monitoring all 64."],
    [{ monitoring: 1, may_have_more: false }, "You chose 100. We found 1 product and are monitoring it."],
    [{}, "Monitoring 100 products. This store may have more."],
    [{ missing: 3 }, "Monitoring 100 products. This store may have more. 3 couldn't be read this time."],
    [{ mode: "whole_store" as const, chosen: null, monitoring: 146, may_have_more: false }, "Monitoring the whole store: 146 products."],
    [{ mode: "whole_store" as const, chosen: null, monitoring: 500 }, "Monitoring 500 products. This store may have more."],
    [{ mode: "specific" as const, chosen: 2, monitoring: 2, may_have_more: false }, "Monitoring the 2 products you chose."],
    [
      { mode: "specific" as const, chosen: 2, monitoring: 2, may_have_more: false, missing: 1 },
      "Monitoring the 2 products you chose. 1 couldn't be read. Check that its link still works.",
    ],
  ])("%j", (over, text) => {
    expect(describeScopeResult(result(over))).toBe(text);
  });

  it("calls a choice a limit, not a count, before a check has run", () => {
    expect(describeChoice({ mode: "count", limit: 100 })).toBe("Up to 100 products");
    expect(describeChoice({ mode: "whole_store" })).toBe("Whole store, up to 500 products");
  });
});
