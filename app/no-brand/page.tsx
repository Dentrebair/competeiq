import { redirect } from "next/navigation";

import { signOut } from "@/app/actions/auth";
import { getBrand, getUser } from "@/lib/dal";

/** Where a login lands when it has no brand, or its brand's pilot has ended (supabase/36). */
export default async function NoBrandPage() {
  const user = await getUser();
  if (!user) redirect("/login");
  if (await getBrand()) redirect("/");

  return (
    <main className="flex min-h-dvh items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-7 shadow-sm">
        <h1 className="text-2xl font-bold tracking-tight text-ink">Your login isn&rsquo;t active yet</h1>
        <p className="mt-3 text-base text-ink-muted">
          You are signed in as <span className="break-words font-medium text-ink">{user.email}</span>, but this login is
          not linked to an active brand. Ask the person who invited you to switch it on, then reload this page.
        </p>
        <form action={signOut} className="mt-6">
          <button
            type="submit"
            className="rounded-lg border border-border px-4 py-2 text-base font-medium text-ink transition-colors hover:bg-surface-sunken"
          >
            Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
