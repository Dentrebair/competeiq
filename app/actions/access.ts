"use server";

import { createClient } from "@/lib/supabase/server";
import { userError } from "@/lib/user-messages";

export interface AccessState {
  error: string | null;
  /** Where the answer will go, once the request is saved. */
  sentTo: string | null;
  /** What was typed, so a mistake does not mean typing it again. */
  email: string;
  store: string;
}

/** The same shape the database checks (supabase/38). */
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const TRY_AGAIN = "That didn't send. Try again in a few minutes.";

/**
 * Somebody asking for access on the homepage. The one action that needs no login: it reads
 * nothing, and `request_access()` can only add a row, a limited number of times a day.
 */
export async function requestAccess(_prev: AccessState, form: FormData): Promise<AccessState> {
  const email = String(form.get("email") ?? "").trim();
  const store = String(form.get("store") ?? "").trim();
  const failed = (error: string): AccessState => ({ error, sentTo: null, email, store });
  const sent: AccessState = { error: null, sentTo: email, email: "", store: "" };

  if (email.length > 254 || !EMAIL.test(email)) return failed("Enter an email address like you@yourbrand.com.");
  if (store.length > 200) return failed("That store address is too long.");
  // No person sees this box, so whoever filled it in is a program. It is told all went well.
  if (form.get("leave_empty")) return sent;

  try {
    const supabase = await createClient();
    const { data, error } = await supabase.rpc("request_access", { p_email: email, p_store: store || null });
    if (error) throw new Error(error.message);
    if (!data) {
      console.error(JSON.stringify({ event: "access_requests_full" }));
      return failed("We have a lot of requests today. Please try again tomorrow.");
    }
  } catch (error) {
    // Logged in full. A visitor has no use for the reason.
    userError("access_request_failed", error, TRY_AGAIN);
    return failed(TRY_AGAIN);
  }
  return sent;
}
