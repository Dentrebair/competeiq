import { describe, expect, it } from "vitest";

import { REQUIRED_PRIVILEGES, missingPrivileges } from "@/worker/privilege-check";

const queryWith = (denied: string[]) => async (_text: string, values: unknown[]) => ({
  rows: [{ ok: !denied.includes(`${values[0]}:${values[1]}`) }],
});

describe("missingPrivileges", () => {
  it("reports nothing when the role has every grant", async () => {
    expect(await missingPrivileges(queryWith([]))).toEqual([]);
  });

  it("names the migration that grants what is missing", async () => {
    const missing = await missingPrivileges(queryWith(["public.brand_profile:SELECT"]));
    expect(missing).toEqual([expect.objectContaining({ table: "public.brand_profile", migration: "09-worker-reads-brand-profile.sql" })]);
  });

  it("checks every required privilege", async () => {
    const seen: string[] = [];
    await missingPrivileges(async (_t, values) => {
      seen.push(`${values[0]}:${values[1]}`);
      return { rows: [{ ok: true }] };
    });
    expect(seen).toHaveLength(REQUIRED_PRIVILEGES.length);
  });
});
