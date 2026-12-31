"use client";

import { useState } from "react";

import { textLink } from "@/components/ui/button";

/** Shown at once. Any more wait behind "Read more". */
const SHOWN = 2;

/** Short bullets, one point each. */
export function Points({ points, shown = SHOWN, className = "" }: { points: string[]; shown?: number; className?: string }) {
  const [more, setMore] = useState(false);
  if (points.length === 0) return null;
  return (
    <div className={`max-w-2xl ${className}`}>
      <ul className="flex list-disc flex-col gap-1.5 pl-5 text-base leading-snug text-ink marker:text-sky">
        {(more ? points : points.slice(0, shown)).map((point) => (
          <li key={point}>{point}</li>
        ))}
      </ul>
      {points.length > shown ? (
        <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={`mt-2 text-sm ${textLink}`}>
          {more ? "Show less" : "Read more"}
        </button>
      ) : null}
    </div>
  );
}
