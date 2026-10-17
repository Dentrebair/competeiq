import type { BrandProfile } from "@/lib/types/database";

/**
 * How well the model can fit its options to the operator's business, as a
 * percent of what it could be told. One place so every screen shows the same
 * figure.
 *
 * Weights add to 100: the store itself matters most (a catalogue read from the
 * feed is fact, an estimate is not), then the operator's own goals, then the
 * details only they know.
 *
 * Client-safe: types only.
 */

const CATALOGUE_WEIGHT: Record<string, number> = {
  confirmed: 40,
  page_data: 30,
  inferred: 20,
  described: 15,
};
const GOALS_WEIGHT = 30;
const NOTES_WEIGHT = 20;
const CATEGORIES_WEIGHT = 10;

type Profile = Pick<BrandProfile, "catalogue_source" | "priorities" | "notes" | "categories"> | null;

/** Whole percent, 0 with no profile at all. */
export function businessFit(profile: Profile): number {
  if (!profile) return 0;
  const catalogue = profile.catalogue_source ? (CATALOGUE_WEIGHT[profile.catalogue_source] ?? 0) : 0;
  const goals = profile.priorities?.trim() ? GOALS_WEIGHT : 0;
  const notes = profile.notes?.trim() ? NOTES_WEIGHT : 0;
  const categories = profile.categories?.length ? CATEGORIES_WEIGHT : 0;
  return catalogue + goals + notes + categories;
}
