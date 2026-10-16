/**
 * How far along a discovery is, as a percentage.
 *
 * It is work done, not time elapsed: each stage's share is its measured duration,
 * and a stage only counts once it has actually finished (the search, which is the
 * long one, advances a little with each web search the model really runs). A round
 * that turns out to be unnecessary is simply never reached, so a discovery that
 * finds enough early jumps to the end instead of crawling there.
 *
 * Durations are seconds measured against the live service, so the shares track
 * where the time really goes. They are estimates of proportion, not promises.
 */

export const WEIGHTS = { profile: 10, search: 35, check: 11, save: 1 } as const;

export type ProgressStage = "profile" | "search" | "check" | "save";

export interface ProgressPosition {
  stage: ProgressStage;
  /** 1-based. Ignored for the profile stage. */
  round?: number;
  /** How far through that stage, 0–1. */
  fraction?: number;
}

const ROUND = WEIGHTS.search + WEIGHTS.check + WEIGHTS.save;
const OFFSET_IN_ROUND = { search: 0, check: WEIGHTS.search, save: WEIGHTS.search + WEIGHTS.check } as const;

/** Searches the model typically runs in one pass; each one is a sixth of the search stage. */
export const EXPECTED_SEARCHES = 6;

export function createProgress({ profile, rounds }: { profile: boolean; rounds: number }) {
  const lead = profile ? WEIGHTS.profile : 0;
  const total = lead + Math.max(1, rounds) * ROUND;
  let highest = 0;

  return {
    /** Percent for a position. Never lower than one already reported, and never 100: only finishing is. */
    at(position: ProgressPosition): number {
      const fraction = Math.min(1, Math.max(0, position.fraction ?? 0));
      let done: number;
      if (position.stage === "profile") {
        done = fraction * WEIGHTS.profile;
      } else {
        const round = Math.max(1, position.round ?? 1);
        done = lead + (round - 1) * ROUND + OFFSET_IN_ROUND[position.stage] + fraction * WEIGHTS[position.stage];
      }
      highest = Math.max(highest, Math.min(99, Math.floor((100 * done) / total)));
      return highest;
    },
    finished(): number {
      highest = 100;
      return 100;
    },
  };
}
