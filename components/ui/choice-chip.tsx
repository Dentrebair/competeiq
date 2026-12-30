import type { ComponentProps } from "react";

const TONE = {
  on: "border-accent bg-accent-wash text-accent",
  off: "border-border text-ink-muted hover:border-border-strong hover:text-ink",
};

/** One of a few answers or filters. Pressed is announced as well as coloured. */
export function ChoiceChip({ on, className = "", ...props }: { on: boolean } & Omit<ComponentProps<"button">, "aria-pressed">) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={`rounded-full border px-3 py-1.5 text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${on ? TONE.on : TONE.off} ${className}`}
      {...props}
    />
  );
}

/** A labelled row of them. */
export const ChoiceGroup = ({ label, className = "", ...props }: { label: string } & ComponentProps<"div">) => (
  <div role="group" aria-label={label} className={`flex flex-wrap gap-2 ${className}`} {...props} />
);
