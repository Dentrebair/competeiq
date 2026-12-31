import type { ComponentProps } from "react";

import { SOFT, TINT, type Hue } from "@/components/ui/hue";

/**
 * One of a few answers or filters. Pressed is announced as well as coloured. Give it a `tone`
 * where the answers mean different things, such as useful and not useful.
 */
export function ChoiceChip({ on, tone, className = "", ...props }: { on: boolean; tone?: Hue } & Omit<ComponentProps<"button">, "aria-pressed">) {
  const off = tone ? `${TINT[tone]} hover:brightness-95` : "bg-fill text-ink hover:bg-fill-hover";
  return (
    <button
      type="button"
      aria-pressed={on}
      className={`min-h-9 rounded-md px-3.5 py-1 text-sm font-semibold transition pointer-coarse:min-h-11 disabled:cursor-not-allowed disabled:opacity-50 ${on ? `${SOFT[tone ?? "blue"]} ring-2 ring-inset ring-current` : off} ${className}`}
      {...props}
    />
  );
}

/** A labelled row of them. */
export const ChoiceGroup = ({ label, className = "", ...props }: { label: string } & ComponentProps<"div">) => (
  <div role="group" aria-label={label} className={`flex flex-wrap gap-2 ${className}`} {...props} />
);
