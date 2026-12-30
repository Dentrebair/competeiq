"use server";

import { redirect } from "next/navigation";

import { safeNext } from "@/lib/safe-next";
import { createClient } from "@/lib/supabase/server";

export interface LoginState {
  error: string | null;
}

export async function login(
  _prevState: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");
  const next = safeNext(formData.get("next"));

  if (!email || !password) {
    return { error: "Enter your email and password." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({ email, password });

  if (error) {
    // Deliberately one message for every failure mode. Supabase distinguishes
    // "wrong password" from "no such user", and reflecting that back confirms
    // whether an address has an account here.
    return { error: "That email and password did not match. Try again." };
  }

  // redirect() signals by throwing, so it has to sit outside any try/catch —
  // wrapping it swallows the redirect and the form appears to do nothing.
  redirect(next);
}

export async function signOut(): Promise<void> {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
