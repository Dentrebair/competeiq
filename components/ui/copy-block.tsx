"use client";

import { useState } from "react";

import { Button } from "@/components/ui/button";

/** Words ready to use somewhere else, with the button that takes them there. */
export function CopyBlock({ label, text, onCopy, quiet = false, className = "" }: { label: string; text: string; onCopy?: () => void; /** For the ones after the first. */ quiet?: boolean; className?: string }) {
  const [copied, setCopied] = useState<"yes" | "no" | null>(null);

  const copy = async () => {
    onCopy?.();
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("no");
    }
  };

  return (
    <div className={`rounded-xl bg-surface-sunken p-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-semibold text-ink">{label}</p>
        <Button size="sm" variant={quiet ? "soft" : "solid"} tone={copied === "yes" ? "green" : "blue"} icon={copied === "yes" ? "check" : undefined} aria-label={copied === "yes" ? `${label} copied` : `Copy: ${label}`} onClick={() => void copy()}>
          {copied === "yes" ? "Copied" : "Copy"}
        </Button>
      </div>
      <p className="mt-2 whitespace-pre-wrap break-words text-base leading-relaxed text-ink">{text}</p>
      {copied === "no" ? <p className="mt-2 text-sm text-red-ink">Couldn&apos;t copy. Select the text and copy it yourself.</p> : null}
    </div>
  );
}
