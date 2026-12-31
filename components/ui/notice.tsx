import type { ReactNode } from "react";

/** What went wrong, beside the thing that went wrong. Renders nothing when nothing did. */
export function ErrorText({ children, className = "" }: { children?: ReactNode; className?: string }) {
  return children ? (
    <p role="alert" className={`text-base text-red-ink ${className}`}>
      {children}
    </p>
  ) : null;
}

const TONE = {
  error: "bg-red-wash text-red-ink",
  warning: "bg-orange-wash text-orange-ink",
  info: "bg-blue-wash text-ink",
};

/** The same in a box, for a problem with a whole panel or page. */
export const Notice = ({ tone = "error", children, className = "" }: { tone?: keyof typeof TONE; children: ReactNode; className?: string }) => (
  <div role={tone === "error" ? "alert" : "status"} className={`rounded-xl px-4 py-3 text-base ${TONE[tone]} ${className}`}>
    {children}
  </div>
);
