import type { ComponentProps } from "react";

import { SOFT, TINT, type Hue } from "@/components/ui/hue";
import { Icon, type IconName } from "@/components/ui/icon";

/** Every button in the product. One place decides what a main, a quiet and a small one look like. */

const BASE =
  "inline-flex items-center justify-center gap-2 rounded-md font-semibold transition duration-150 active:scale-[0.98] " +
  "disabled:cursor-not-allowed disabled:bg-fill disabled:text-ink-faint disabled:brightness-100 disabled:active:scale-100";

/** `solid` is the main thing to do in a section, and `soft` everything else. On blue they are `bright` and `clear`. */
type Variant = "solid" | "soft" | "bright" | "clear";

const SIZE = {
  sm: "min-h-9 px-4 text-sm pointer-coarse:min-h-11",
  md: "min-h-11 px-5 text-base",
} as const;

/** The colour says what kind of thing it does: hue.ts. A soft one without a colour is grey, for cancel and the like. */
type Look = { variant?: Variant; tone?: Hue; size?: keyof typeof SIZE };

/** The only two dark enough for white text: the main button on a screen, and confirming a removal. */
const MAIN: Partial<Record<Hue, string>> = { blue: "bg-primary text-on-solid", red: "bg-danger text-on-solid" };

const paint = (variant: Variant, tone?: Hue) => {
  if (variant === "bright") return "bg-on-solid text-hero hover:bg-on-solid-muted";
  if (variant === "clear") return "border border-on-solid text-on-solid hover:bg-on-solid/15";
  if (variant === "solid") return `${MAIN[tone ?? "blue"] ?? SOFT[tone ?? "blue"]} hover:brightness-95`;
  return tone ? `${TINT[tone]} hover:brightness-95` : "bg-fill text-ink hover:bg-fill-hover";
};

/** For a link that should look like a button. */
export const buttonClass = ({ variant = "solid", tone, size = "md" }: Look = {}) => `${BASE} ${paint(variant, tone)} ${SIZE[size]}`;

export function Button({ variant, tone, size, icon, className = "", type = "button", children, ...props }: Look & { icon?: IconName } & ComponentProps<"button">) {
  return (
    <button type={type} className={`${buttonClass({ variant, tone, size })} ${className}`} {...props}>
      {icon ? <Icon name={icon} className="-ml-0.5 size-4" /> : null}
      {children}
    </button>
  );
}

const TEXT = "font-medium underline decoration-1 underline-offset-4 disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline";

/** A link in running text, or a button that reads like one. */
export const textLink = `${TEXT} text-accent hover:text-accent-hover`;
export const quietLink = `${TEXT} text-ink-muted hover:text-ink`;
