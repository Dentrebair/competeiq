import "server-only";

import type { Supabase } from "@/lib/agent/session";
import type { Blueprint } from "@/lib/types/database";
import { userError } from "@/lib/user-messages";

export type ReadyBlueprint = Blueprint & { report: NonNullable<Blueprint["report"]> };

/** A finished Blueprint, or why there is nothing to work from. */
export async function readBlueprint(supabase: Supabase, id: string): Promise<ReadyBlueprint | string> {
  const { data, error } = await supabase.from("blueprints").select("*").eq("id", id).eq("status", "ready").maybeSingle();
  if (error) return userError("blueprint_unreadable", error.message, "Could not read that Blueprint. Try again.", { blueprintId: id });
  if (!data?.report) return "That Blueprint is not here any more. Reload the page.";
  return data as ReadyBlueprint;
}
