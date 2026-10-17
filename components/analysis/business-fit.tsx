"use client";

import Link from "next/link";
import { createContext, useContext, type ReactNode } from "react";

import { progressColor } from "@/lib/progress-color";

/**
 * A small "Business fit 70%" badge by generated options: how much of the
 * operator's business the model was given to work with. Hover for what it means;
 * click to improve it in Store Setup.
 *
 * The figure is worked out once in the app layout and provided here, so the three
 * screens that show options do not each read the profile.
 */

const FitContext = createContext<number | null>(null);

export function BusinessFitProvider({ value, children }: { value: number; children?: ReactNode }) {
  return <FitContext.Provider value={value}>{children}</FitContext.Provider>;
}

export function BusinessFit({ className = "" }: { className?: string }) {
  const percent = useContext(FitContext);
  if (percent === null) return null;

  return (
    <Link
      href="/store-setup"
      title="This score is based on your current business context"
      className={`inline-flex items-center gap-2 rounded-full border border-border bg-surface-sunken px-3 py-1 text-sm font-medium text-ink-muted transition-colors hover:border-border-strong hover:text-ink ${className}`}
    >
      <span aria-hidden className="size-2 rounded-full" style={{ background: progressColor(percent) }} />
      <span>
        Business fit <span className="tabular font-semibold text-ink">{percent}%</span>
      </span>
    </Link>
  );
}
