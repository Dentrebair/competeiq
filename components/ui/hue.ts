/**
 * The ten colours, and what each is for. Classes are written out in full because Tailwind
 * only builds the ones it can read in the source.
 *
 *   red     high, and anything that is gone or removed
 *   amber   medium, and "not yet"
 *   green   low, good news, and starting a check
 *   purple  written by AI
 *   blue    the ordinary next step
 *
 * The other five only tell things apart: pages, competitors and kinds of change.
 */
export type Hue = "blue" | "sky" | "purple" | "pink" | "red" | "orange" | "amber" | "green" | "teal" | "slate";

/** Light, with its own text on it: the square behind an icon, a label, a picked choice. */
export const SOFT: Record<Hue, string> = {
  blue: "bg-blue-soft text-blue-ink",
  sky: "bg-sky-soft text-sky-ink",
  purple: "bg-purple-soft text-purple-ink",
  pink: "bg-pink-soft text-pink-ink",
  red: "bg-red-soft text-red-ink",
  orange: "bg-orange-soft text-orange-ink",
  amber: "bg-amber-soft text-amber-ink",
  green: "bg-green-soft text-green-ink",
  teal: "bg-teal-soft text-teal-ink",
  slate: "bg-slate-soft text-slate-ink",
};

/** Lighter still: a choice not picked yet. */
export const TINT: Record<Hue, string> = {
  blue: "bg-blue-wash text-blue-ink",
  sky: "bg-sky-wash text-sky-ink",
  purple: "bg-purple-wash text-purple-ink",
  pink: "bg-pink-wash text-pink-ink",
  red: "bg-red-wash text-red-ink",
  orange: "bg-orange-wash text-orange-ink",
  amber: "bg-amber-wash text-amber-ink",
  green: "bg-green-wash text-green-ink",
  teal: "bg-teal-wash text-teal-ink",
  slate: "bg-slate-wash text-slate-ink",
};

/** Clear and bright, for bars and dots. Never behind text. */
export const BAR: Record<Hue, string> = {
  blue: "bg-blue",
  sky: "bg-sky",
  purple: "bg-purple",
  pink: "bg-pink",
  red: "bg-red",
  orange: "bg-orange",
  amber: "bg-amber",
  green: "bg-green",
  teal: "bg-teal",
  slate: "bg-slate",
};

/** As text by itself. */
export const INK: Record<Hue, string> = {
  blue: "text-blue-ink",
  sky: "text-sky-ink",
  purple: "text-purple-ink",
  pink: "text-pink-ink",
  red: "text-red-ink",
  orange: "text-orange-ink",
  amber: "text-amber-ink",
  green: "text-green-ink",
  teal: "text-teal-ink",
  slate: "text-slate-ink",
};

/** For names. None of the colours that say how serious something is. */
const FOR_NAMES: Hue[] = ["blue", "purple", "pink", "teal", "orange", "sky"];

/** The same name always gets the same colour, on every page. */
export function hueOf(name: string): Hue {
  let sum = 0;
  for (const letter of name.trim().toLowerCase()) sum = (sum * 31 + letter.codePointAt(0)!) % 100_003;
  return FOR_NAMES[sum % FOR_NAMES.length];
}

/** What an answer says about a suggestion, wherever it is asked. */
export const ANSWER_HUE = {
  useful: "green",
  not_useful: "red",
  acted_on: "blue",
  no_time: "amber",
  drove_results: "green",
  no_results: "slate",
  not_relevant: "red",
  implemented: "blue",
  chosen: "blue",
  skipped: "slate",
  rejected: "red",
  helped: "green",
  did_not_help: "red",
  too_early: "amber",
} satisfies Record<string, Hue>;
