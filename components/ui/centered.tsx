import type { ReactNode } from "react";

import { CARD } from "@/components/page-header";
import { BrandMark, Headline, Rings } from "@/components/ui/brand";

/** One card on the blue every page opens with, for the pages outside the app: signing in, and links from messages. */
export const Centered = ({ above, below, children }: { above?: ReactNode; below?: ReactNode; children: ReactNode }) => (
  <main className="relative isolate flex min-h-dvh items-center justify-center overflow-hidden bg-linear-to-b from-hero from-50% to-hero-deep px-4 py-12 text-on-solid">
    <Rings className="absolute -right-40 -top-40 -z-10 size-[640px] max-w-none max-sm:hidden" />
    <div className="w-full max-w-sm">
      <p className="mb-8 flex items-center justify-center gap-2.5 font-display text-xl font-bold tracking-tight">
        <BrandMark className="size-9 rounded-lg ring-1 ring-on-solid/40" />
        REAL-LEAD
      </p>
      {above}
      <div className={`p-6 text-ink sm:p-8 ${CARD}`}>{children}</div>
      {below}
    </div>
  </main>
);

/** What the card on it opens with. */
export const CenteredHeading = ({ label, children }: { label: string; children: string }) => (
  <>
    <p className="eyebrow">{label}</p>
    <h1 className="mt-1.5 text-[26px] leading-tight text-ink">
      <Headline>{children}</Headline>
    </h1>
  </>
);
