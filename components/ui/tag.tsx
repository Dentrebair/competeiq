import type { ReactNode } from "react";

import { SOFT, type Hue } from "@/components/ui/hue";

/** The shape of every small label. Its colours are added to it. */
export const TAG = "inline-flex shrink-0 items-center whitespace-nowrap rounded-sm px-2 py-1 text-xs font-semibold uppercase leading-none tracking-wide";

/** One word or two about the thing beside it. */
export const Tag = ({ hue, className = "", children }: { hue: Hue; className?: string; children: ReactNode }) => <span className={`${TAG} ${SOFT[hue]} ${className}`}>{children}</span>;
