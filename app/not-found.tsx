import Link from "next/link";

import { buttonClass } from "@/components/ui/button";
import { Centered, CenteredHeading } from "@/components/ui/centered";

export default function NotFound() {
  return (
    <Centered>
      <CenteredHeading label="Page not found">Nothing lives here</CenteredHeading>
      <p className="mt-3 text-base text-ink-muted">The address may be old, or have a typing mistake in it.</p>
      <Link href="/" className={`mt-6 ${buttonClass()}`}>
        Go to Overview
      </Link>
    </Centered>
  );
}
