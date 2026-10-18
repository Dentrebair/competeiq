import { tidyText } from "@/lib/tidy-text";

/**
 * Break a block of prose into short points for reading.
 *
 * New analyses already arrive as one point per line. Older ones (and any the model
 * still writes as a paragraph) are split into sentences instead, so every
 * analysis reads the same way. Client-safe.
 */
export function toPoints(text: string | null | undefined, max = 5): string[] {
  const source = tidyText(text).trim();
  if (!source) return [];

  const lines = source
    .split(/\r?\n+/)
    .map((line) => line.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);

  const chunks =
    lines.length > 1
      ? lines
      : mergeAbbreviations(
          // A single paragraph: split after a full stop, "?" or "!" followed by a capital letter or figure.
          (lines[0] ?? source).split(/(?<=[.!?])\s+(?=[A-Z0-9₹$£€"'(])/).map((part) => part.trim()).filter(Boolean),
        );

  return chunks.slice(0, max);
}

const ABBREVIATION = /(?:^|\s)(?:Dr|Mr|Mrs|Ms|Prof|St|vs|Inc|Co|Ltd|No|U\.S|U\.K|e\.g|i\.e)\.$/;

/** Rejoin a split that landed after an abbreviation, e.g. "Dr." from "Dr. Tim's". */
function mergeAbbreviations(parts: string[]): string[] {
  const out: string[] = [];
  for (const part of parts) {
    const last = out[out.length - 1];
    if (last !== undefined && ABBREVIATION.test(last)) out[out.length - 1] = `${last} ${part}`;
    else out.push(part);
  }
  return out;
}
