import Link from "next/link";
import type { ReactNode } from "react";

import { PLACES } from "@/components/places";
import { TimeAgo } from "@/components/time-ago";
import { SOFT, type Hue } from "@/components/ui/hue";
import { Icon, type IconName } from "@/components/ui/icon";

/** The four things worth knowing before anything else. Each one opens the page behind its number. */
export function AtAGlance({
  waiting,
  smaller,
  following,
  limit,
  lastCheck,
}: {
  /** Important changes nobody has read. The same number as on Alerts and in the menu. */
  waiting: number;
  smaller: number;
  following: number;
  limit: number;
  /** When a store was last read successfully. */
  lastCheck: string | null;
}) {
  return (
    <ul className="grid grid-cols-2 gap-3 @3xl:grid-cols-4 @3xl:gap-4">
      <Tile href="/alerts" hue={waiting ? "red" : "green"} icon={waiting ? "alerts" : "check"} value={waiting} label={waiting ? "Important changes" : "All caught up"} />
      <Tile href="/alerts?show=smaller" hue="amber" icon="eye" value={smaller} label="Smaller changes" />
      <Tile href="/competitors" hue={PLACES.competitors.hue} icon={PLACES.competitors.icon} value={`${following} of ${limit}`} label="Competitors followed" />
      <Tile href="/competitors" hue="purple" icon="clock" value={lastCheck ? <TimeAgo iso={lastCheck} /> : "Not yet"} words label="Last check" />
    </ul>
  );
}

function Tile({ href, hue, icon, value, label, words = false }: { href: string; hue: Hue; icon: IconName; value: ReactNode; label: string; /** The value is words, so it is set smaller. */ words?: boolean }) {
  return (
    <li>
      <Link href={href} className={`group flex h-full flex-col rounded-2xl p-4 transition hover:brightness-97 @3xl:p-5 ${SOFT[hue]}`}>
        <span className="flex items-center justify-between">
          <Icon name={icon} className="size-5" />
          <Icon name="right" className="size-4.5 transition-transform group-hover:translate-x-1" />
        </span>
        <span className={`tabular mt-auto flex min-h-12 items-end pt-3 font-display font-light leading-none tracking-tight ${words ? "text-2xl @3xl:text-[28px]" : "text-[40px] @3xl:text-5xl"}`}>{value}</span>
        <span className="mt-1.5 text-sm font-medium leading-tight @3xl:text-base">{label}</span>
      </Link>
    </li>
  );
}
