import type { ReactNode } from "react";

import { Panel } from "@/components/page-header";

/** One titled card in Store setup. */
export const SetupSection = ({ id, title, description, children }: { id?: string; title: string; description?: ReactNode; children: ReactNode }) => (
  <Panel id={id} className="scroll-mt-16 p-5 sm:p-6 lg:scroll-mt-4">
    <h2 className="text-xl font-bold tracking-tight text-ink">{title}</h2>
    {description ? <p className="mt-1.5 text-base text-ink-muted">{description}</p> : null}
    {children}
  </Panel>
);
