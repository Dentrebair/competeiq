import type { Metadata } from "next";

import { GoLink } from "@/components/go/go-link";
import { Centered } from "@/components/ui/centered";

export const metadata: Metadata = {
  title: "REAL-LEAD",
  // The next page must not learn where they came from: this address carries a signed link.
  referrer: "no-referrer",
};

/** Where links in emails and Slack messages land (lib/notify/links.ts). Needs no login. */
export default function GoPage() {
  return (
    <Centered>
      <GoLink />
    </Centered>
  );
}
