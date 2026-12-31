import type { ReactNode } from "react";

import { WIDTH } from "@/components/page-header";
import { Headline } from "@/components/ui/brand";
import { BeforeAfter, SeverityChip, SignalTile } from "@/components/ui/chips";

import type { Example } from "./examples";

/** One part of the homepage: a small label, a big heading without its full stop, and what it is about. */
export const Section = ({
  id,
  label,
  title,
  line,
  children,
}: {
  id?: string;
  label: string;
  title: string;
  line?: string;
  children: ReactNode;
}) => (
  <section id={id} className={`pt-20 sm:pt-28 ${WIDTH}`}>
    <SectionHeading label={label} title={title} line={line} />
    <div className="mt-8 sm:mt-10">{children}</div>
  </section>
);

export const SectionHeading = ({ label, title, line, onBlue = false }: { label: string; title: string; line?: string; onBlue?: boolean }) => (
  <div className="max-w-2xl">
    <p className={`eyebrow ${onBlue ? "text-sun" : ""}`}>{label}</p>
    <h2 className="mt-2 text-[32px] font-extrabold leading-[1.1] tracking-[-0.025em] sm:text-[44px]">
      <Headline>{title}</Headline>
    </h2>
    {line ? <p className={`mt-3 text-pretty text-lg leading-snug ${onBlue ? "text-on-solid" : "text-ink-muted"}`}>{line}</p> : null}
  </div>
);

/** What happened, the way the top of every alert says it. */
export const ExampleHeading = ({ example, big = false }: { example: Example; big?: boolean }) => (
  <div>
    <div className="flex items-start gap-3">
      <SignalTile type={example.signal} className="mt-0.5 size-9 rounded-lg" />
      <div className="min-w-0 flex-1">
        <p className="text-base text-ink-muted">{example.store}</p>
        <h3 className={`font-display font-bold leading-tight tracking-tight text-ink ${big ? "text-2xl" : "text-xl"}`}>{example.title}</h3>
      </div>
      <SeverityChip severity={example.severity} className="mt-1" />
    </div>
    <p className="tabular mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 text-lg">
      <BeforeAfter before={example.before} after={example.after} />
      <span className="text-base text-ink-muted">{example.item}</span>
    </p>
  </div>
);
