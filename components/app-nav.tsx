"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type MouseEvent } from "react";

import { WIDTH } from "@/components/page-header";
import { PLACES, isAt, type Place } from "@/components/places";
import { Avatar } from "@/components/ui/avatar";
import { BrandMark } from "@/components/ui/brand";
import { Icon } from "@/components/ui/icon";

const { overview, blueprint, alerts, competitors, reports, setup, account } = PLACES;

/** Five is as many as a thumb can tell apart. The Blueprint is reached from the Overview on a phone. */
const TABS: Place[] = [overview, alerts, competitors, reports, setup];

interface NavProps {
  email: string;
  unreadCount: number;
  /** Only brands that are new or small have one. */
  showBlueprint: boolean;
}

/**
 * The places in the app: a white bar that stays at the top on a wide screen, and tabs along
 * the bottom on a narrow one. Opening the chat narrows the bar, so its parts give way by the
 * bar's own width.
 */
export function AppNav({ email, unreadCount, showBlueprint }: NavProps) {
  const pathname = usePathname();
  // Lights up what was pressed at once, rather than when its page arrives.
  const [going, setGoing] = useState<{ from: string; to: string } | null>(null);
  const at = going?.from === pathname ? going.to : pathname;

  const link = (place: Place) => ({
    place,
    here: isAt(place.href, at),
    count: place === alerts ? unreadCount : 0,
    onPress: (event: MouseEvent) => {
      // One opened in a new tab leaves this page where it is.
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) setGoing({ from: pathname, to: place.href });
    },
  });

  const name = email.split("@")[0].replace(/[._-]+/g, " ") || "Account";

  return (
    <>
      <div className={`relative z-30 lg:sticky lg:top-0 print:hidden ${WIDTH}`}>
        <div className="@container rounded-b-2xl border-x border-b border-border bg-surface lg:shadow-[0_10px_30px_-18px_rgb(3_6_29/0.45)]">
          <div className="flex h-14 items-center gap-1 px-4 lg:h-16 lg:px-5">
            <Link href="/" onClick={link(overview).onPress} className="mr-auto flex min-h-11 items-center gap-2.5 rounded-md font-display text-xl font-bold tracking-tight text-ink lg:mr-2 @3xl:mr-4">
              <BrandMark />
              <span className="lg:sr-only lg:@4xl:not-sr-only">REAL-LEAD</span>
            </Link>
            <nav aria-label="Main" className="hidden flex-1 gap-1 self-stretch lg:flex">
              <BarLink {...link(overview)} />
              {showBlueprint ? <BarLink {...link(blueprint)} className="hidden @3xl:flex" /> : null}
              <BarLink {...link(alerts)} />
              <BarLink {...link(competitors)} />
              <BarLink {...link(reports)} />
              <Link
                href={setup.href}
                onClick={link(setup).onPress}
                aria-current={link(setup).here ? "page" : undefined}
                className={`ml-auto flex min-h-10 items-center gap-2 self-center rounded-md border border-accent px-3.5 text-[15px] font-semibold transition-colors ${link(setup).here ? "bg-blue-wash text-blue-ink" : "text-accent hover:bg-blue-wash"}`}
              >
                <Icon name="setup" className="size-4.5" />
                <span className="sr-only whitespace-nowrap @4xl:not-sr-only">{setup.label}</span>
              </Link>
            </nav>
            <Link href={account.href} onClick={link(account).onPress} aria-current={link(account).here ? "page" : undefined} className="ml-2 rounded-md">
              <Avatar name={name} className="size-10 text-sm" />
              <span className="sr-only">Your account</span>
            </Link>
          </div>
        </div>
      </div>

      <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden">
        <ul className="mx-auto flex max-w-xl">
          {TABS.map((place) => (
            <li key={place.href} className="min-w-0 flex-1">
              <TabLink {...link(place)} />
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}

interface LinkProps {
  place: Place;
  here: boolean;
  count: number;
  onPress: (event: MouseEvent) => void;
}

const Unread = ({ count, className }: { count: number; className: string }) =>
  count > 0 ? (
    <span className={`tabular rounded-sm bg-danger text-center font-semibold text-on-solid ${className}`}>
      {count > 99 ? "99+" : count}
      <span className="sr-only"> unread</span>
    </span>
  ) : null;

/** The page on show is blue, with a line along the edge of the bar it sits on. */
function BarLink({ place, here, count, onPress, className = "flex" }: LinkProps & { className?: string }) {
  return (
    <Link
      href={place.href}
      onClick={onPress}
      aria-current={here ? "page" : undefined}
      className={`relative items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[15px] font-semibold transition-colors focus-visible:-outline-offset-3 @3xl:px-3 ${
        here ? "text-accent after:absolute after:inset-x-2 after:bottom-0 @3xl:after:inset-x-3 after:h-[3px] after:bg-accent" : "text-ink hover:text-accent"
      } ${className}`}
    >
      {place.label}
      <Unread count={count} className="min-w-5 px-1 text-xs leading-5" />
    </Link>
  );
}

function TabLink({ place, here, count, onPress }: LinkProps) {
  return (
    <Link
      href={place.href}
      onClick={onPress}
      aria-current={here ? "page" : undefined}
      className={`relative flex min-h-14 flex-col items-center justify-center gap-1 text-[11px] focus-visible:-outline-offset-3 ${
        here ? "font-semibold text-accent after:absolute after:inset-x-4 after:top-0 after:h-[3px] after:bg-accent" : "font-medium text-ink-muted"
      }`}
    >
      <Icon name={place.icon} className="size-5.5" />
      {place.label}
      <Unread count={count} className="absolute left-1/2 top-1.5 ml-1.5 min-w-4.5 px-1 text-[11px] leading-[18px]" />
    </Link>
  );
}
