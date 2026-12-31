import { describe, expect, it } from "vitest";

import { isFirstCheck } from "@/lib/alert-events";
import { changesByCompetitor, CHANGES_SHOWN, needsAttention, tabOf } from "@/lib/overview";
import type { Alert } from "@/lib/types/database";

let next = 1;
const alert = (over: Partial<Alert> = {}): Alert =>
  ({
    id: next++,
    created_at: "2026-12-20T10:00:00Z",
    competitor_id: "a",
    competitor_name: "Acme",
    signal_type: "sku_price_change",
    severity: "high",
    ai_available: true,
    is_read: false,
    event: "price_cut",
    product_title: "Beans",
    facts: {},
    ...over,
  }) as Alert;

const acme = { id: "a", name: "Acme", active: true };
const bolt = { id: "b", name: "Bolt", active: true };

describe("isFirstCheck", () => {
  it("knows a first check, old or new, from something the competitor did", () => {
    expect(isFirstCheck({ event: "first_check" })).toBe(true);
    expect(isFirstCheck({ event: null, product_title: "Baseline established — 5 products tracked" })).toBe(true);
    expect(isFirstCheck({ event: "launch", product_title: "Baseline established tee" })).toBe(false);
    expect(isFirstCheck({ event: null, product_title: "3 products added" })).toBe(false);
  });
});

describe("tabOf", () => {
  const tab = tabOf([acme]);

  it("puts what matters first, small moves second and the rest away", () => {
    expect(tab(alert())).toBe("attention");
    expect(tab(alert({ severity: "low" }))).toBe("weekly");
    expect(tab(alert({ is_read: true }))).toBe("earlier");
    expect(tab(alert({ competitor_id: null, competitor_name: "Gone" }))).toBe("earlier");
  });

  it("never calls a first check a change", () => {
    expect(tab(alert({ event: "first_check", severity: "low" }))).toBe("earlier");
  });

  it("counts the same as the list beside each competitor", () => {
    const all = [alert(), alert({ severity: "medium" }), alert({ severity: "low" }), alert({ is_read: true })];
    const { changes, waitingBeyond } = changesByCompetitor([acme], all).current[0];
    expect(all.map(tab).filter((name) => name === "attention")).toHaveLength(changes.filter(needsAttention).length + waitingBeyond);
  });
});

describe("changesByCompetitor", () => {
  it("does not count a first check as a change, but says what it saved", () => {
    const { current } = changesByCompetitor([acme], [alert({ event: null, product_title: "Baseline established — 5 products tracked", facts: undefined })]);
    expect(current[0]).toMatchObject({ total: 0, changes: [], latestAt: null, firstCheckProducts: 5 });
  });

  it("lists every competitor, quiet and paused ones included, with the one that needs attention first", () => {
    const { current } = changesByCompetitor([bolt, { ...acme }, { id: "c", name: "Cafe", active: false }], [alert()]);
    expect(current.map(({ name, status, total }) => [name, status, total])).toEqual([
      ["Acme", "following", 1],
      ["Bolt", "following", 0],
      ["Cafe", "paused", 0],
    ]);
  });

  it("keeps removed competitors apart, and leaves out those with nothing but a first check", () => {
    const { current, past } = changesByCompetitor(
      [acme],
      [
        alert({ competitor_id: null, competitor_name: "Gone" }),
        alert({ competitor_id: null, competitor_name: "Never changed", event: "first_check" }),
      ],
    );
    expect(current[0].total).toBe(0);
    expect(past.map(({ name, status }) => [name, status])).toEqual([["Gone", "past"]]);
  });

  it("gives a competitor its history back when it is followed again, and follows a rename", () => {
    const { current, past } = changesByCompetitor([acme], [alert({ competitor_id: null }), alert({ competitor_name: "Acme Old Name" })]);
    expect(current[0].total).toBe(2);
    expect(past).toEqual([]);
  });

  it("puts urgent changes first, then newest, and does not move one for being read", () => {
    const low = alert({ severity: "low", created_at: "2026-12-29T10:00:00Z" });
    const older = alert({ is_read: true, created_at: "2026-12-18T10:00:00Z" });
    const newer = alert({ created_at: "2026-12-19T10:00:00Z" });
    const medium = alert({ severity: "medium", created_at: "2026-12-28T10:00:00Z" });
    const [group] = changesByCompetitor([acme], [low, medium, older, newer]).current;
    expect(group.changes.map(({ id }) => id)).toEqual([newer, older, medium, low].map(({ id }) => id));
    expect(group.latestAt).toBe("2026-12-29T10:00:00Z");
    expect(group.changes.map(needsAttention)).toEqual([true, false, true, false]);
  });

  it("caps the list, and still counts what is beyond it", () => {
    const [group] = changesByCompetitor([acme], Array.from({ length: CHANGES_SHOWN + 3 }, () => alert())).current;
    expect(group.changes).toHaveLength(CHANGES_SHOWN);
    expect(group).toMatchObject({ total: CHANGES_SHOWN + 3, waitingBeyond: 3 });
  });
});
