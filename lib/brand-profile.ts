import "server-only";

import { brandProfileContext } from "@/lib/brand-context";
import { createClient } from "@/lib/supabase/server";
import type { BrandProfile, BrandRule } from "@/lib/types/database";

/**
 * The operator's own business, as context for every model call.
 *
 * Without this, every recommendation in the product is reasoning about the
 * operator's position purely from their competitor's website — which is how you
 * end up asserting "high impact on first-time buyers" for a brand whose customer
 * mix nothing in the system has ever seen.
 *
 * Callers must have already established the operator's identity through
 * `requireUser()` / `requireUserOrRespond()`. This module reads through the
 * request-scoped Supabase client, so RLS is a live backstop either way, but the
 * authorization decision belongs at the entry point — see lib/dal.ts.
 */

/** The single profile row, or null before onboarding has run. */
export async function readBrandProfile(): Promise<BrandProfile | null> {
  const supabase = await createClient();

  const { data, error } = await supabase
    .from("brand_profile")
    .select("*")
    .limit(1)
    .maybeSingle();

  // A missing profile is a normal state, not an error — the app works without
  // one, it just reasons less well. Anything else is worth surfacing in logs.
  if (error) {
    console.error("[brand-profile] read failed:", error.message);
    return null;
  }

  return (data as BrandProfile | null) ?? null;
}

/** The owner's own rules, oldest first. Empty when there are none, or they cannot be read. */
export async function readBrandRules(): Promise<BrandRule[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("brand_rules").select("*").order("created_at");
  if (error) console.error("[brand-rules] read failed:", error.message);
  return data ?? [];
}

/**
 * Convenience for the common case: read and render in one call.
 *
 * Returns a string that is safe to interpolate into a prompt whether or not a
 * profile exists — empty string when there is none.
 */
export async function brandContextBlock(): Promise<string> {
  const [profile, rules] = await Promise.all([readBrandProfile(), readBrandRules()]);
  const block = brandProfileContext(profile, rules);
  return block ? `${block}\n\n` : "";
}
