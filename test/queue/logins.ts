import type { Client, QueryResult } from "pg";

export type Sql = (text: string, params?: unknown[]) => Promise<QueryResult<Record<string, unknown>>>;

/** A login for a brand, by default the only brand there is. Created once per email. */
export async function login(admin: Client, email: string, brandId?: string | null): Promise<string> {
  const known = await admin.query("select id from auth.users where email = $1", [email]);
  if (known.rows[0]) return known.rows[0].id;
  const { id } = (await admin.query("insert into auth.users (email) values ($1) returning id", [email])).rows[0];
  if (brandId !== null) {
    await admin.query("insert into public.brand_members (user_id, brand_id) values ($1, coalesce($2, (select id from public.brands)))", [id, brandId ?? null]);
  }
  return id;
}

/** Run statements the way Supabase does for that login, then roll everything back. */
export async function asLogin(admin: Client, userId: string, fn: (sql: Sql) => Promise<void>): Promise<void> {
  await admin.query("begin");
  try {
    await admin.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated" })]);
    await admin.query("set local role authenticated");
    await fn((text, params) => admin.query(text, params));
  } finally {
    await admin.query("rollback");
  }
}
