"use client";

import { Button, textLink } from "@/components/ui/button";
import { Centered, CenteredHeading } from "@/components/ui/centered";

/** The whole screen, when there is no page left to show the problem in. Never says what broke: the server log does. */
export const Broken = ({ retry }: { retry: () => void }) => (
  <Centered>
    <CenteredHeading label="Something went wrong">{"This page couldn't load"}</CenteredHeading>
    <p className="mt-3 text-base text-ink-muted">Nothing you saved is lost. Try again, or come back in a minute.</p>
    <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-3">
      <Button onClick={retry}>Try again</Button>
      {/* A full load on purpose: whatever broke may still be in the page's memory. */}
      {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
      <a href="/" className={`text-base ${textLink}`}>
        Go to Overview
      </a>
    </div>
  </Centered>
);
