import type { Metadata } from "next";

import { GoLink } from "@/components/go/go-link";

export const metadata: Metadata = {
  title: "REAL-LEAD",
  // The next page must not learn where they came from: this address carries a signed link.
  referrer: "no-referrer",
};

/** Where links in emails and Slack messages land (lib/notify/links.ts). Needs no login. */
export default function GoPage() {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4 py-12">
      <div className="w-full max-w-md rounded-2xl border border-border bg-surface p-7 shadow-sm">
        <GoLink />
      </div>
    </main>
  );
}
