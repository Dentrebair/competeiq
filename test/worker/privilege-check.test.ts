import { describe, expect, it } from "vitest";

import { REQUIRED_PRIVILEGES, missingPrivileges } from "@/worker/privilege-check";

const queryWith = (denied: string[]) => async (_text: string, values: unknown[]) => {
  const key = values.length === 3 ? `${values[0]}.${values[1]}:${values[2]}` : `${values[0]}:${values[1]}`;
  return { rows: [{ ok: !denied.includes(key) }] };
};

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
      seen.push(values.join(":"));
      return { rows: [{ ok: true }] };
    });
    expect(seen).toHaveLength(REQUIRED_PRIVILEGES.length);
  });

  it("reports a migration whose column does not exist yet", async () => {
    const missing = await missingPrivileges(async (text, values) => {
      if (values[1] === "impact_score") throw new Error('column "impact_score" of relation "alerts" does not exist');
      return { rows: [{ ok: true }] };
    });
    expect(missing).toEqual([expect.objectContaining({ column: "impact_score", migration: "26-alert-impact-score.sql" })]);
  });
});
