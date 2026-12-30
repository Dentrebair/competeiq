import type { ReactNode } from "react";

/** What went wrong, beside the thing that went wrong. Renders nothing when nothing did. */
export function ErrorText({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return children ? (
    <p role="alert" className={`text-base text-sev-critical ${className}`}>
      {children}
    </p>
  ) : null;
}

const TONE = {
  error: "border-sev-critical/40 bg-sev-critical-wash text-sev-critical",
  warning: "border-sev-high/40 bg-sev-high-wash text-sev-high",
  info: "border-border bg-surface-sunken text-ink-muted",
};

/** The same in a box, for a problem with a whole panel or page. */
export const Notice = ({ tone = "error", children, className = "" }: { tone?: keyof typeof TONE; children: ReactNode; className?: string }) => (
  <div role={tone === "error" ? "alert" : "status"} className={`rounded-xl border px-4 py-3 text-base ${TONE[tone]} ${className}`}>
    {children}
  </div>
);
