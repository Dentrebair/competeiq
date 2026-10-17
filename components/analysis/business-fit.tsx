"use client";

import Link from "next/link";
import { createContext, useContext, type ReactNode } from "react";

import type { ProfileAccuracy } from "@/lib/profile-accuracy";

/**
 * A short note under generated options: how well they can fit this business
 * depends on what has been saved about it, and what to add to improve that.
 * Hidden once there is nothing worth adding.
 *
 * The accuracy is worked out once in the app layout and provided here, so the
 * three screens that show options do not each read the profile.
 */

const AccuracyContext = createContext<ProfileAccuracy | null>(null);

export function ProfileAccuracyProvider({ value, children }: { value: ProfileAccuracy; children: ReactNode }) {
  return <AccuracyContext.Provider value={value}>{children}</AccuracyContext.Provider>;
}

export function AccuracyNote({ className = "" }: { className?: string }) {
  const accuracy = useContext(AccuracyContext);
  if (!accuracy || accuracy.level === "good" || accuracy.actions.length === 0) return null;

  const lead =
    accuracy.level === "low"
      ? "These options are general: we know little about your business."
      : "These options fit your business only as far as we know it.";

  return (
    <aside className={`rounded-lg border border-border bg-surface-sunken px-4 py-3 text-sm text-ink-muted ${className}`}>
      <p className="font-medium text-ink">{lead}</p>
      <p className="mt-1">To make them more accurate:</p>
      <ul className="mt-1 list-disc space-y-0.5 pl-5">
        {accuracy.actions.slice(0, 3).map((action) => (
          <li key={action}>{action}</li>
        ))}
      </ul>
      <Link href="/store-setup" className="mt-2 inline-block font-medium text-accent underline-offset-4 hover:underline">
        Update Store Setup
      </Link>
    </aside>
  );
}
