import type { BrandProfile } from "@/lib/types/database";

/**
 * How closely a candidate competitor matches the operator's own business.
 *
 * Computed from data we can show, not a number a model invented: category
 * overlap, price-range overlap and currency, plus one small, bounded judgement
 * of customer fit from the search step. Every part is returned, so the screen
 * can say *why* a store scored 72% instead of presenting a bare figure.
 *
 * A part we have no data for is left out and the rest are re-weighted, rather
 * than counted as zero (which would punish a sparse profile) or as a match
 * (which would flatter it). With no data parts at all the score rests on the
 * model's judgement alone, so it is capped and flagged `limitedData`.
 */

export const MIN_MATCH_PCT = 40;

export type ModelFit = "none" | "partial" | "good" | "strong";

const FIT_SCORE: Record<ModelFit, number> = { none: 0, partial: 1 / 3, good: 2 / 3, strong: 1 };

const LIMITED_DATA_CAP = 70;

const WEIGHTS = { categories: 40, price: 30, currency: 10, fit: 20 } as const;

export interface MatchPart {
  key: keyof typeof WEIGHTS;
  label: string;
  /** 0–1. */
  score: number;
  weight: number;
  note: string;
}

export interface MatchResult {
  /** Whole percent, 0–100. */
  score: number;
  parts: MatchPart[];
  limitedData: boolean;
}

export interface CandidateProfile {
  categories: string[];
  titles: string[];
  priceMin: number | null;
  priceMax: number | null;
  currency: string | null;
}

const STOPWORDS = new Set([
  "and", "the", "for", "with", "new", "sale", "all", "shop", "collection", "collections",
  "product", "products", "default", "other", "misc", "best", "seller", "sellers", "featured",
]);

function tokens(values: string[]): Set<string> {
  const out = new Set<string>();
  for (const value of values) {
    for (const raw of value.toLowerCase().split(/[^a-z0-9]+/)) {
      if (raw.length < 3 || STOPWORDS.has(raw)) continue;
      out.add(raw.length > 3 && raw.endsWith("s") && !raw.endsWith("ss") ? raw.slice(0, -1) : raw);
    }
  }
  return out;
}

function priceOverlap(
  profileMin: number,
  profileMax: number,
  candMin: number,
  candMax: number,
): number {
  if (profileMax > profileMin) {
    const overlap = Math.max(0, Math.min(profileMax, candMax) - Math.max(profileMin, candMin));
    return Math.min(1, overlap / (profileMax - profileMin));
  }
  // A single price point: inside the candidate's range, else how near it is.
  if (profileMin >= candMin && profileMin <= candMax) return 1;
  const gap = profileMin < candMin ? candMin - profileMin : profileMin - candMax;
  return Math.max(0, 1 - gap / profileMin);
}

export function matchScore(
  profile: Pick<BrandProfile, "categories" | "price_min" | "price_max" | "currency">,
  candidate: CandidateProfile,
  fit: ModelFit,
): MatchResult {
  const parts: MatchPart[] = [];

  const mine = tokens(profile.categories ?? []);
  const theirs = tokens([...candidate.categories, ...candidate.titles]);
  if (mine.size > 0 && theirs.size > 0) {
    const shared = [...mine].filter((t) => theirs.has(t));
    parts.push({
      key: "categories",
      label: "Category overlap",
      score: shared.length / mine.size,
      weight: WEIGHTS.categories,
      note: shared.length
        ? `Shares ${shared.length} of your ${mine.size} category terms (${shared.slice(0, 4).join(", ")})`
        : `None of your ${mine.size} category terms appear in their catalogue`,
    });
  }

  const sameCurrency =
    profile.currency && candidate.currency
      ? profile.currency.toUpperCase() === candidate.currency.toUpperCase()
      : null;

  if (
    sameCurrency !== false &&
    profile.price_min !== null &&
    profile.price_max !== null &&
    candidate.priceMin !== null &&
    candidate.priceMax !== null
  ) {
    parts.push({
      key: "price",
      label: "Price range",
      score: priceOverlap(profile.price_min, profile.price_max, candidate.priceMin, candidate.priceMax),
      weight: WEIGHTS.price,
      note: `Their range ${candidate.priceMin}–${candidate.priceMax} against yours ${profile.price_min}–${profile.price_max}`,
    });
  }

  if (sameCurrency !== null) {
    parts.push({
      key: "currency",
      label: "Market",
      score: sameCurrency ? 1 : 0,
      weight: WEIGHTS.currency,
      note: sameCurrency ? "Sells in the same currency" : "Sells in a different currency",
    });
  }

  const dataParts = parts.length;
  parts.push({
    key: "fit",
    label: "Customer fit",
    score: FIT_SCORE[fit],
    weight: WEIGHTS.fit,
    note: {
      none: "Unlikely to share your customers",
      partial: "Overlaps some of your customers",
      good: "Likely shares many of your customers",
      strong: "Closely matches your customers",
    }[fit],
  });

  const totalWeight = parts.reduce((sum, p) => sum + p.weight, 0);
  const raw = parts.reduce((sum, p) => sum + p.score * p.weight, 0) / totalWeight;
  const limitedData = dataParts === 0;
  const score = Math.round(Math.min(raw * 100, limitedData ? LIMITED_DATA_CAP : 100));

  return { score, parts, limitedData };
}
