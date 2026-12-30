import type { ReactNode } from "react";

/**
 * The building blocks of a detail view where each kind of content has its own
 * colour: the numbers are blue, the "so what" is amber, the action green, the deeper
 * reading violet, the conversation pink. Colour is a second way to find your place
 * before reading; it is fixed per kind so the same thing is always the same colour.
 *
 * `SectionCard` is always open (the main reading); `CollapsibleSection` starts shut
 * and costs one line until opened, using the browser's own <details>, so it is
 * keyboard-accessible with nothing to maintain.
 */

export type SectionTone = "evidence" | "insight" | "action" | "deeper" | "ask";

const TONE: Record<SectionTone, { text: string; wash: string; border: string }> = {
  evidence: { text: "text-sec-evidence", wash: "bg-sec-evidence-wash", border: "border-sec-evidence/30" },
  insight: { text: "text-sec-insight", wash: "bg-sec-insight-wash", border: "border-sec-insight/30" },
  action: { text: "text-sec-action", wash: "bg-sec-action-wash", border: "border-sec-action/30" },
  deeper: { text: "text-sec-deeper", wash: "bg-sec-deeper-wash", border: "border-sec-deeper/30" },
  ask: { text: "text-sec-ask", wash: "bg-sec-ask-wash", border: "border-sec-ask/30" },
};

const svg = {
  viewBox: "0 0 16 16",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
  className: "size-4",
};

/** Small line icons, one per kind of section. */
export const SECTION_ICONS: Record<SectionTone, ReactNode> = {
  evidence: (
    <svg {...svg}>
      <path d="M2.5 13.5h11M4 13.5V8m4 5.5V3.5m4 10V6.5" />
    </svg>
  ),
  insight: (
    <svg {...svg}>
      <path d="M6 12.2h4M6.6 14h2.8M8 1.8a4.2 4.2 0 0 0-2.4 7.7c.5.4.8.9.8 1.5v.2h3.2V11c0-.6.3-1.1.8-1.5A4.2 4.2 0 0 0 8 1.8Z" />
    </svg>
  ),
  action: (
    <svg {...svg}>
      <path d="M2.5 8h9m0 0L8.2 4.7M11.5 8l-3.3 3.3M13.5 3v10" />
    </svg>
  ),
  deeper: (
    <svg {...svg}>
      <path d="m8 2 6 3-6 3-6-3 6-3Zm-6 6 6 3 6-3m-12 3 6 3 6-3" />
    </svg>
  ),
  ask: (
    <svg {...svg}>
      <path d="M14 9.4a2 2 0 0 1-2 2H6l-3.2 2.4V4.6a2 2 0 0 1 2-2h7.2a2 2 0 0 1 2 2Z" />
    </svg>
  ),
};

export function SectionIcon({ tone }: { tone: SectionTone }) {
  const t = TONE[tone];
  return (
    <span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-lg ${t.wash} ${t.text}`}>
      {SECTION_ICONS[tone]}
    </span>
  );
}

export function SectionCard({
  tone,
  title,
  aside,
  children,
  className = "",
}: {
  tone: SectionTone;
  title: string;
  /** Right-aligned beside the title, e.g. a small label. */
  aside?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  const t = TONE[tone];
  return (
    <section className={`rounded-xl border border-border bg-surface p-5 shadow-[var(--shadow-card)] ${className}`}>
      <div className="flex items-center gap-3">
        <SectionIcon tone={tone} />
        <h3 className={`text-sm font-semibold uppercase tracking-wider ${t.text}`}>{title}</h3>
        {aside ? <div className="ml-auto">{aside}</div> : null}
      </div>
      <div className="mt-3">{children}</div>
    </section>
  );
}

export function CollapsibleSection({
  tone,
  title,
  hint,
  defaultOpen = false,
  children,
}: {
  tone: SectionTone;
  title: string;
  /** One line shown while shut, so the section says what is inside. */
  hint?: string;
  defaultOpen?: boolean;
  children?: ReactNode;
}) {
  const t = TONE[tone];
  return (
    <details open={defaultOpen} className={`group rounded-xl border bg-surface shadow-[var(--shadow-card)] ${t.border}`}>
      <summary className="flex cursor-pointer list-none items-center gap-3 rounded-xl px-5 py-3.5 [&::-webkit-details-marker]:hidden">
        <SectionIcon tone={tone} />
        <span className={`text-sm font-semibold uppercase tracking-wider ${t.text}`}>{title}</span>
        {hint ? <span className="hidden min-w-0 truncate text-sm text-ink-faint sm:inline group-open:hidden">{hint}</span> : null}
        <svg
          aria-hidden
          viewBox="0 0 16 16"
          className="ml-auto size-4 shrink-0 text-ink-faint transition-transform group-open:rotate-180"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="m4 6 4 4 4-4" />
        </svg>
      </summary>
      <div className={`border-t px-5 py-4 ${t.border}`}>{children}</div>
    </details>
  );
}
