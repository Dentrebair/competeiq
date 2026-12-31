"use client";

import { usePathname } from "next/navigation";

import { CARD, PageBody, PageHeader } from "@/components/page-header";
import { placeAt } from "@/components/places";

/**
 * Shown the moment a page is asked for, while its data is read: the page's real heading, and
 * the outline of what follows. One file for every page, so it takes the heading from the address.
 */
export default function Loading() {
  return (
    <main aria-busy>
      <PageHeader place={placeAt(usePathname())} />
      <PageBody>
        <p role="status" className="sr-only">
          Loading
        </p>
        {["h-28", "h-72", "h-40"].map((height) => (
          <div key={height} aria-hidden className={`animate-pulse p-6 ${CARD} ${height}`}>
            <div className="h-5 w-2/5 max-w-60 rounded-md bg-fill" />
            <div className="mt-4 h-4 w-3/5 max-w-96 rounded-md bg-fill" />
          </div>
        ))}
      </PageBody>
    </main>
  );
}
