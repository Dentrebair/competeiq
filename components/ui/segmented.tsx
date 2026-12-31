"use client";

import { SOFT, TINT, type Hue } from "@/components/ui/hue";

/** One of two or three views, side by side. The one on show stands out, in its own colour if it has one, and is announced. */
export function Segmented<T extends string>({
  label,
  value,
  onChange,
  options,
  className = "",
}: {
  /** Read aloud before the options. */
  label: string;
  value: T;
  onChange: (value: T) => void;
  options: { value: T; label: string; count?: number; tone?: Hue }[];
  className?: string;
}) {
  return (
    <div role="group" aria-label={label} className={`inline-flex max-w-full rounded-lg bg-fill p-1 ${className}`}>
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(option.value)}
            className={`min-h-9 min-w-0 flex-auto whitespace-nowrap rounded-md px-3.5 text-sm transition-colors pointer-coarse:min-h-10 ${
              on ? `font-semibold shadow-sm ${option.tone ? SOFT[option.tone] : "bg-raised text-ink"}` : "font-medium text-ink-muted hover:text-ink"
            }`}
          >
            {option.label}{" "}
            {option.count === undefined ? null : (
              <span className={`tabular ml-0.5 ${on ? "" : option.tone ? `rounded-sm px-1.5 py-0.5 text-xs font-semibold ${TINT[option.tone]}` : "text-ink-faint"}`}>{option.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
