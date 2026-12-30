import type { ComponentProps } from "react";

/** Every button in the product. One place decides what a primary, a secondary and a small one look like. */

const BASE = "inline-flex items-center justify-center gap-2 rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-60";

const VARIANT = {
  /** The one main thing to do in a section. */
  solid: "bg-solid font-semibold text-solid-ink hover:bg-solid-hover",
  /** The one main thing to do on a whole page, such as signing in. */
  accent: "bg-accent font-semibold text-accent-contrast hover:bg-accent-hover",
  outline: "border border-border bg-surface font-medium text-ink hover:border-border-strong hover:bg-surface-sunken",
  danger: "bg-sev-critical font-semibold text-surface hover:opacity-90",
} as const;

const SIZE = {
  sm: "px-3 py-1.5 text-sm",
  md: "min-h-11 px-4 py-2 text-base",
} as const;

type Look = { variant?: keyof typeof VARIANT; size?: keyof typeof SIZE };

/** For a link that should look like a button. */
export const buttonClass = ({ variant = "solid", size = "md" }: Look = {}) => `${BASE} ${VARIANT[variant]} ${SIZE[size]}`;

export function Button({ variant, size, className = "", type = "button", ...props }: Look & ComponentProps<"button">) {
  return <button type={type} className={`${buttonClass({ variant, size })} ${className}`} {...props} />;
}

const TEXT = "font-medium underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:text-ink-faint disabled:no-underline";

/** A link in running text, or a button that reads like one. */
export const textLink = `${TEXT} text-accent`;
export const quietLink = `${TEXT} text-ink-muted hover:text-ink`;
