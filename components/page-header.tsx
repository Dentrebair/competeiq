import type { ComponentProps, ReactNode } from "react";

import { PLACES, type Place, type PlaceName } from "@/components/places";
import { Headline, Rings } from "@/components/ui/brand";
import { INK, type Hue } from "@/components/ui/hue";
import { Icon, type IconName } from "@/components/ui/icon";

/** One width for the menu and every page, so nothing jumps sideways between them. */
export const WIDTH = "mx-auto w-full max-w-6xl px-4 sm:px-8";

/**
 * What a page opens with: where you are, what it comes down to, one line, and what to do next.
 * It runs up behind the menu, and the first card overlaps its lower edge (`PageBody`).
 */
export function PageHeader({
  place,
  headline,
  subtitle,
  actions,
}: {
  place: PlaceName;
  /** Instead of the page's usual heading, and without a full stop. */
  headline?: string;
  subtitle?: string;
  /** Buttons that show up on blue: `bright` for the first and `clear` for the rest. */
  actions?: ReactNode;
}) {
  const page: Place = PLACES[place];
  const title = headline ?? page.headline;
  const line = subtitle ?? page.line;
  return (
    <header className="on-blue relative isolate -mt-14 overflow-hidden rounded-b-3xl bg-linear-to-b from-hero from-60% to-hero-deep pb-22 pt-24 text-on-solid lg:-mt-16 lg:pb-26 lg:pt-29">
      <Rings className="absolute -right-32 -top-20 -z-10 size-72 sm:-right-10 sm:-top-24 sm:size-[460px]" />
      <div className={`flex flex-wrap items-end justify-between gap-x-10 gap-y-5 ${WIDTH}`}>
        <div className="min-w-0 max-w-2xl">
          <p className="eyebrow text-on-solid">{page.label}</p>
          {title ? (
            <h1 className="mt-2.5 text-[34px] font-extrabold leading-[1.08] tracking-[-0.025em] sm:text-5xl">
              <Headline>{title}</Headline>
            </h1>
          ) : (
            // The heading is part of what is still being read.
            <span aria-hidden className="mt-3 block h-9 w-72 max-w-full animate-pulse rounded-lg bg-on-solid/20 sm:h-12 sm:w-96" />
          )}
          {line ? <p className="mt-2.5 text-base text-on-solid sm:text-lg">{line}</p> : null}
        </div>
        {actions ? <div className="flex flex-wrap gap-3">{actions}</div> : null}
      </div>
    </header>
  );
}

/** Everything below it, with the same margins on every page. */
export const PageBody = ({ children, className = "" }: { children: ReactNode; className?: string }) => (
  <div className={`relative -mt-12 lg:-mt-14 ${WIDTH}`}>
    <div className={`flex flex-col gap-4 sm:gap-5 ${className}`}>{children}</div>
  </div>
);

/** What makes something a card, for the few that cannot be a `Panel`. */
export const CARD = "rounded-2xl border border-border bg-surface";

export const Panel = ({ className = "", ...props }: ComponentProps<"section">) => <section className={`${CARD} ${className}`} {...props} />;

/** What opens most cards: a small label in the card's colour, a heading, and one line. */
export function PanelHeading({
  icon,
  hue = "blue",
  label,
  title,
  description,
  aside,
  small = false,
  className = "",
}: {
  icon?: IconName;
  hue?: Hue;
  label: string;
  /** Without a full stop. */
  title: string;
  description?: string;
  aside?: ReactNode;
  /** For the second heading in a card, or a card that only asks something. */
  small?: boolean;
  className?: string;
}) {
  return (
    <div className={`flex flex-wrap items-end justify-between gap-x-6 gap-y-4 ${className}`}>
      <div className="min-w-0">
        <p className={`eyebrow flex items-center gap-1.5 ${INK[hue]}`}>
          {icon ? <Icon name={icon} className="size-4" /> : null}
          {label}
        </p>
        <h2 className={`leading-tight text-ink ${small ? "mt-1 text-xl" : "mt-1.5 text-2xl"}`}>
          <Headline>{title}</Headline>
        </h2>
        {description ? <p className="mt-1 max-w-2xl text-base text-ink-muted">{description}</p> : null}
      </div>
      {aside ? <div className="flex max-w-full shrink-0 items-center gap-2">{aside}</div> : null}
    </div>
  );
}
