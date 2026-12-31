import { Client } from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

/** What a stranger on the internet can do with the homepage's form (npm run test:queue). */

const ADMIN_URL = process.env.QUEUE_TEST_ADMIN_URL ?? "";

describe.skipIf(!ADMIN_URL)("asking for access without a login", () => {
  let admin: Client;
  const saved = async () => (await admin.query("select email, store from public.access_requests order by id")).rows;
  /** One statement the way Supabase runs it for a visitor, kept when it works. */
  const visitor = async (sql: string, params: unknown[] = []) => {
    await admin.query("begin");
    try {
      await admin.query("set local role anon");
      const { rows } = await admin.query(sql, params);
      await admin.query("commit");
      return rows;
    } catch (error) {
      await admin.query("rollback");
      throw error;
    }
  };
  const ask = async (email: string, store: string | null = null) => (await visitor("select public.request_access($1, $2) as ok", [email, store]))[0].ok;

  beforeAll(async () => {
    admin = new Client({ connectionString: ADMIN_URL });
    await admin.connect();
  });
  beforeEach(() => admin.query("truncate public.access_requests"));
  afterAll(async () => {
    await admin.query("truncate public.access_requests");
    await admin.end();
  });

  it("adds a request", async () => {
    expect(await ask(" founder@brand.example ", " brand.example ")).toBe(true);
    expect(await ask("other@brand.example", " ")).toBe(true);
    expect(await saved()).toEqual([
      { email: "founder@brand.example", store: "brand.example" },
      { email: "other@brand.example", store: null },
    ]);
  });

  it("answers the same for an address already on the list, and leaves that request alone", async () => {
    await ask("founder@brand.example", "brand.example");
    expect(await ask("Founder@Brand.example", "somebody-else.example")).toBe(true);
    expect(await saved()).toEqual([{ email: "founder@brand.example", store: "brand.example" }]);
  });

  it.each(["", "founder", "a b@brand.example", `${"a".repeat(250)}@brand.example`])("refuses %j", async (email) => {
    await expect(ask(email)).rejects.toThrow(/check constraint/);
  });

  it("stops taking them for the day once there are far too many", async () => {
    await admin.query("insert into public.access_requests (email) select 'p' || n || '@brand.example' from generate_series(1, 200) n");
    expect(await ask("late@brand.example")).toBe(false);
    await admin.query("update public.access_requests set created_at = now() - interval '2 days'");
    expect(await ask("late@brand.example")).toBe(true);
  });

  it.each([
    "select * from public.access_requests",
    "insert into public.access_requests (email) values ('x@brand.example')",
    "update public.access_requests set store = 'x'",
    "delete from public.access_requests",
  ])("cannot do anything else: %s", async (sql) => {
    await expect(visitor(sql)).rejects.toThrow(/permission denied/);
  });
});
