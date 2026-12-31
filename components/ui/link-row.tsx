import Link from "next/link";

import { CARD } from "@/components/page-header";
import type { Hue } from "@/components/ui/hue";
import { Icon, IconTile, type IconName } from "@/components/ui/icon";

/** A card that is one link: where it goes, and a line on why. */
export const LinkRow = ({ href, title, note, icon, hue }: { href: string; title: string; note?: string; icon: IconName; hue: Hue }) => (
  <Link href={href} className={`group flex min-h-14 items-center gap-4 px-5 py-4 transition-colors hover:border-accent sm:px-6 ${CARD}`}>
    <IconTile hue={hue} className="size-9 rounded-lg">
      <Icon name={icon} className="size-5" />
    </IconTile>
    <span className="min-w-0 flex-1">
      <span className="block text-base font-semibold text-ink group-hover:text-accent">{title}</span>
      {note ? <span className="block text-sm text-ink-muted">{note}</span> : null}
    </span>
    <Icon name="right" className="size-5 text-accent transition-transform group-hover:translate-x-1" />
  </Link>
);
