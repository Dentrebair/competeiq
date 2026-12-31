"use client";

import { usePathname } from "next/navigation";

import { PageBody, PageHeader } from "@/components/page-header";
import { placeAt } from "@/components/places";
import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/empty";

/** A page that could not be read. The menu stays, so the other pages are still one click away. */
export default function PageError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <main>
      <PageHeader place={placeAt(usePathname())} headline="This page couldn't load" subtitle="The rest of the app still works." />
      <PageBody>
        <Empty icon="clock" hue="amber" title="Try again in a moment" action={<Button onClick={retry}>Try again</Button>}>
          Nothing you saved is lost. If it keeps happening, tell the person who invited you.
        </Empty>
      </PageBody>
    </main>
  );
}
