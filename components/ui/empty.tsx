import type { ReactNode } from "react";

import { Panel } from "@/components/page-header";
import { Headline } from "@/components/ui/brand";
import type { Hue } from "@/components/ui/hue";
import { Icon, IconTile, type IconName } from "@/components/ui/icon";

/** What a page shows when it has nothing to show yet: why, and the one thing to do about it. */
export const Empty = ({ icon, hue, title, action, children }: { icon: IconName; hue: Hue; title: string; action?: ReactNode; children: ReactNode }) => (
  <Panel className="px-6 py-14 text-center sm:py-16">
    <IconTile hue={hue} className="mx-auto mb-4 size-11 rounded-lg">
      <Icon name={icon} className="size-6" />
    </IconTile>
    <h2 className="text-2xl leading-tight text-ink">
      <Headline>{title}</Headline>
    </h2>
    <p className="mx-auto mt-2 max-w-md text-base text-ink-muted">{children}</p>
    {action ? <div className="mt-6">{action}</div> : null}
  </Panel>
);
