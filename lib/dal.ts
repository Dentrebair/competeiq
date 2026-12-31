import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";

/**
 * Data Access Layer — the actual authorization boundary for this app.
 *
 * Why this exists rather than trusting proxy.ts: the Next.js auth guide is
 * explicit that proxy checks are "optimistic" and optional. Proxy runs on every
 * request including prefetches, it is a network-edge concern, and history has
 * shown framework-level request-filtering to be bypassable (CVE-2025-29927 was
 * exactly a middleware auth bypass). So proxy handles session *refresh* and
 * bounces obvious anonymous traffic; authorization is verified here, adjacent to
 * the data, on every read.
 *
 * Every Server Component, Route Handler, and Server Action that touches
 * operator data calls `requireUser()` first. No exceptions — a route that skips
 * it is unprotected regardless of what proxy.ts says.
 */

/**
 * Resolve the current user, or null.
 *
 * Uses `getUser()`, never `getSession()`. `getSession()` decodes the JWT out of
 * the cookie without verifying it, so on the server it is only as trustworthy as
 * the cookie — which is to say, not. `getUser()` revalidates the token against
 * Supabase Auth. The cost is a network call, which `cache()` collapses to one per
 * request no matter how many components ask.
 */
export const getUser = cache(async (): Promise<User | null> => {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) return null;
  return user;
});

export interface Brand {
  id: string;
  name: string;
  maxCompetitors: number;
  maxAiUsdPerDay: number;
}

/**
 * The brand this login belongs to, with what it may use (supabase/36). Null when it has
 * none, or its pilot has ended. Row-level security decides which brand comes back, so
 * there is no id here for anyone to change.
 */
export const getBrand = cache(async (): Promise<Brand | null> => {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("brands")
    .select("id, name, max_competitors, max_ai_usd_per_day")
    .limit(1)
    .maybeSingle();

  // Not the same as having no brand: an owner must not be told their account is gone
  // because one read failed.
  if (error) throw new Error(`Could not read this login's brand: ${error.message}`);
  if (!data) return null;
  return {
    id: data.id,
    name: data.name,
    maxCompetitors: data.max_competitors,
    maxAiUsdPerDay: Number(data.max_ai_usd_per_day),
  };
});

/**
 * Require an owner: signed in, and with a brand. Redirects to /login or /no-brand.
 *
 * `redirect()` throws internally, so this never returns for an anonymous
 * caller — no need to branch on the result at call sites.
 */
export async function requireUser(): Promise<User> {
  // Asked together to save a wait on every page. Nobody signed in gets no brand from the
  // database either way, and that answer is only looked at once there is a user.
  const [user, brand] = await Promise.allSettled([getUser(), getBrand()]);
  if (user.status === "rejected") throw user.reason;
  if (!user.value) redirect("/login");
  if (brand.status === "rejected") throw brand.reason;
  if (!brand.value) redirect("/no-brand");
  return user.value;
}

/**
 * Same check for Route Handlers, which should answer with a status rather than redirect.
 * Returns null on success so callers can `if (unauthorized) return unauthorized`.
 */
export async function requireUserOrRespond(): Promise<Response | null> {
  const user = await getUser();
  if (!user) return Response.json({ error: "Not authenticated" }, { status: 401 });
  try {
    if (await getBrand()) return null;
  } catch (error) {
    console.error(JSON.stringify({ event: "brand_unreadable", error: error instanceof Error ? error.message : String(error) }));
    return Response.json({ error: "Couldn't load your account. Try again in a moment." }, { status: 503 });
  }
  return Response.json({ error: "This login is not linked to an active brand." }, { status: 403 });
}
