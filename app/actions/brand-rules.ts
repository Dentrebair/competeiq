"use server";

import { requireUser } from "@/lib/dal";
import { MAX_RULES, MAX_RULE_CHARS, MIN_RULE_CHARS, isSalesChannel } from "@/lib/merchant-profile";
import { createClient } from "@/lib/supabase/server";
import type { BrandRule } from "@/lib/types/database";
import { userError } from "@/lib/user-messages";

export type RuleResult = { ok: true; rule: BrandRule } | { ok: false; error: string };

/** Add one of the owner's own rules. Every later AI call is told to follow it. */
export async function addBrandRule(text: unknown, channel: unknown): Promise<RuleResult> {
  await requireUser();

  const rule = typeof text === "string" ? text.replace(/\s+/g, " ").trim() : "";
  if (rule.length < MIN_RULE_CHARS || rule.length > MAX_RULE_CHARS) {
    return { ok: false, error: `Write the rule in ${MIN_RULE_CHARS} to ${MAX_RULE_CHARS} characters.` };
  }
  if (channel !== null && !isSalesChannel(channel)) return { ok: false, error: "That channel wasn't recognised." };

  const supabase = await createClient();
  const { count, error: countError } = await supabase.from("brand_rules").select("id", { count: "exact", head: true });
  if (countError) return { ok: false, error: userError("add_rule_failed", countError.message, "Couldn't save the rule. Try again.") };
  if ((count ?? 0) >= MAX_RULES) return { ok: false, error: `You have ${MAX_RULES} rules, which is the most. Remove one first.` };

  const { data, error } = await supabase.from("brand_rules").insert({ rule_text: rule, channel }).select().single();
  if (error) return { ok: false, error: userError("add_rule_failed", error.message, "Couldn't save the rule. Try again.") };
  return { ok: true, rule: data };
}

export async function removeBrandRule(id: unknown): Promise<{ ok: boolean; error?: string }> {
  await requireUser();
  if (typeof id !== "string" || !id) return { ok: false, error: "That rule wasn't recognised." };

  const supabase = await createClient();
  const { error } = await supabase.from("brand_rules").delete().eq("id", id);
  if (error) return { ok: false, error: userError("remove_rule_failed", error.message, "Couldn't remove the rule. Try again.") };
  return { ok: true };
}
