import type { ReactNode } from "react";

import { CARD } from "@/components/page-header";
import type { Hue } from "@/components/ui/hue";
import { Icon, IconTile, type IconName } from "@/components/ui/icon";

/** Plus while shut and minus while open. It asks its own fold, because one can sit inside another. */
const PlusMinus = () => (
  <svg aria-hidden viewBox="0 0 16 16" className="size-4 shrink-0 text-accent" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M2.5 8h11" />
    <path d="M8 2.5v11" className="origin-center transition-transform [details[open]>summary_&]:scale-y-0" />
  </svg>
);

/**
 * Something worth having that most visits do not need. One line until it is asked for.
 * A row inside a card by default, and a card of its own on the page with `card`.
 */
export const Fold = ({
  title,
  icon,
  hue = "slate",
  hint,
  card = false,
  defaultOpen = false,
  id,
  children,
  className = "",
}: {
  title: string;
  icon?: IconName;
  hue?: Hue;
  /** What is inside, or how it is set right now. */
  hint?: ReactNode;
  card?: boolean;
  defaultOpen?: boolean;
  id?: string;
  children: ReactNode;
  className?: string;
}) => (
  <details id={id} open={defaultOpen} className={`${card ? CARD : "border-t border-border"} ${className}`}>
    <summary
      className={`flex min-h-12 cursor-pointer list-none items-center gap-3 py-3 text-base [&::-webkit-details-marker]:hidden ${
        card ? "rounded-2xl px-5 hover:bg-surface-sunken sm:px-6 sm:py-4" : "hover:text-accent"
      }`}
    >
      {icon ? (
        <IconTile hue={hue}>
          <Icon name={icon} className="size-4" />
        </IconTile>
      ) : null}
      {/* Side by side where there is room, and the hint under the title on a phone. */}
      <span className="flex min-w-0 flex-1 flex-col gap-x-4 @2xl:flex-row @2xl:items-center @2xl:justify-between">
        <span className={`@2xl:shrink-0 ${card ? "font-display text-lg font-bold leading-snug tracking-tight" : "font-semibold"}`}>{title}</span>
        {hint ? <span className="min-w-0 text-sm text-pretty text-ink-faint @2xl:text-right">{hint}</span> : null}
      </span>
      <PlusMinus />
    </summary>
    <div className={card ? "px-5 pb-5 sm:px-6 sm:pb-6" : "pb-4"}>{children}</div>
  </details>
);
