import type { BrandProfile } from "@/lib/types/database";

/**
 * How much the model actually knows about the operator's business, and what
 * they can add to make its recommendations fit it better. One place so every
 * screen that shows options says the same thing.
 *
 * Client-safe: types only.
 */

export type AccuracyLevel = "low" | "fair" | "good";

export interface ProfileAccuracy {
  level: AccuracyLevel;
  /** Short, actionable: what to add. Empty when there is nothing worth adding. */
  actions: string[];
}

type Profile = Pick<BrandProfile, "catalogue_source" | "priorities" | "notes" | "categories" | "url"> | null;

export function profileAccuracy(profile: Profile): ProfileAccuracy {
  if (!profile) {
    return {
      level: "low",
      actions: [
        "Add your store's web address, or describe your business, so options are about your products and prices.",
        "Say what you're aiming for, such as protecting premium pricing or growing repeat orders.",
      ],
    };
  }

  const actions: string[] = [];
  let weak = 0;

  if (profile.catalogue_source === "described" || !profile.url) {
    weak += 1;
    actions.push("Add your store's web address so prices and products are read from it, not estimated.");
  } else if (profile.catalogue_source === "inferred") {
    weak += 1;
    actions.push("Your product and price details were estimated from your site. Check them in Store Setup.");
  }

  if (!profile.priorities?.trim()) {
    weak += 1;
    actions.push("Add your goals, such as protecting premium pricing or growing repeat orders.");
  }

  if (!profile.notes?.trim()) {
    actions.push("Add details only you know: margins you won't go below, key products, who buys from you.");
  }

  const level: AccuracyLevel = weak >= 2 ? "low" : weak === 1 ? "fair" : actions.length ? "fair" : "good";
  return { level, actions };
}
