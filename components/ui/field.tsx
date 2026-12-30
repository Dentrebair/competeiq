import type { ComponentProps, ReactNode } from "react";

/** Text boxes, dropdowns and switches, so every form looks and behaves the same. */

const BOX =
  "rounded-lg border border-border bg-surface text-base text-ink transition-colors placeholder:text-ink-faint hover:border-border-strong " +
  "focus:border-accent focus:outline-2 focus:outline-offset-0 focus:outline-accent disabled:cursor-not-allowed disabled:bg-surface-sunken disabled:opacity-60";

export const Input = ({ className = "", ...props }: ComponentProps<"input">) => (
  <input className={`min-h-11 min-w-0 px-3.5 py-2 ${BOX} ${className}`} {...props} />
);

export const Textarea = ({ className = "", ...props }: ComponentProps<"textarea">) => (
  <textarea className={`w-full px-3.5 py-2.5 ${BOX} ${className}`} {...props} />
);

/** A dropdown with our own arrow. The label is always read aloud, and shown above it when `showLabel` is set. */
export function Select({ label, showLabel = false, className = "", children, ...props }: { label: string; showLabel?: boolean } & ComponentProps<"select">) {
  return (
    <label className={`max-w-full ${showLabel ? "block" : "inline-block"} ${className}`}>
      <span className={showLabel ? "mb-2 block text-sm font-semibold text-ink" : "sr-only"}>{label}</span>
      <span className="relative block">
        <select className={`w-full min-w-0 appearance-none truncate pl-3 pr-8 ${showLabel ? "min-h-11 py-2" : "py-1.5"} ${BOX}`} {...props}>
          {children}
        </select>
        <Chevron className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-ink-faint" />
      </span>
    </label>
  );
}

export const Chevron = ({ className = "size-4" }: { className?: string }) => (
  <svg aria-hidden viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="m4 6 4 4 4-4" />
  </svg>
);

/** A label, an optional line of help, and the box it belongs to. */
export function Field({ id, label, hint, className = "", children }: { id: string; label: string; hint?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <label htmlFor={id} className="block text-sm font-semibold text-ink">
        {label}
      </label>
      {hint ? <p className="mt-1 text-sm text-ink-muted">{hint}</p> : null}
      <div className="mt-2">{children}</div>
    </div>
  );
}

export function Switch({ checked, disabled, onChange, label }: { checked: boolean; disabled?: boolean; onChange: (next: boolean) => void; label: string }) {
  return (
    <label className={`relative inline-flex shrink-0 ${disabled ? "" : "cursor-pointer"}`}>
      <span className="sr-only">{label}</span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(event) => onChange(event.target.checked)} className="peer sr-only" />
      <span className="block h-7 w-12 rounded-full bg-border-strong shadow-inner transition-colors peer-checked:bg-accent peer-disabled:opacity-40 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-accent" />
      <span className="pointer-events-none absolute left-1 top-1 size-5 rounded-full bg-surface shadow-sm transition-transform peer-checked:translate-x-5 peer-disabled:opacity-60" />
    </label>
  );
}
