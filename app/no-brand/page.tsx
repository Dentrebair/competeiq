import { redirect } from "next/navigation";

import { signOut } from "@/app/actions/auth";
import { Button } from "@/components/ui/button";
import { Centered, CenteredHeading } from "@/components/ui/centered";
import { getBrand, getUser } from "@/lib/dal";

/** Where a login lands when it has no brand, or its brand's pilot has ended (supabase/36). */
export default async function NoBrandPage() {
  const user = await getUser();
  if (!user) redirect("/login");
  if (await getBrand()) redirect("/");

  return (
    <Centered>
      <CenteredHeading label="Your login">{"Your login isn't active yet"}</CenteredHeading>
      <p className="mt-3 text-base text-ink-muted">
        You are signed in as <span className="break-words font-medium text-ink">{user.email}</span>, but this login is
        not linked to an active brand. Ask the person who invited you to switch it on, then reload this page.
      </p>
      <form action={signOut} className="mt-6">
        <Button type="submit" variant="soft">
          Sign out
        </Button>
      </form>
    </Centered>
  );
}
