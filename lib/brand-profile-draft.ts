import type { BrandProfileDraft } from "@/app/actions/onboarding";

/**
 * Checks a brand-profile draft before it is written.
 *
 * The draft is built on the server, handed to the browser to review, and sent
 * back to be saved, so by the time it arrives it is just client input: the
 * types say what it should be, not what it is. This bounds sizes and shapes so a
 * malformed or oversized draft is refused rather than stored and later fed into
 * model prompts. Returns a cleaned copy.
 */

const CATALOGUE_SOURCES = new Set(["confirmed", "page_data", "inferred", "described"]);

const LIMITS = {
  url: 2048,
  name: 120,
  platform: 40,
  category: 60,
  categories: 30,
  prose: 1000,
  count: 10_000_000,
} as const;

export const MAX_BRAND_CONTEXT_CHARS = 2000;

export type DraftCheck = { ok: true; draft: BrandProfileDraft } | { ok: false; error: string };

function text(value: unknown, max: number): string | null | undefined {
  if (value === null || value === undefined) return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length > max) return undefined;
  return trimmed === "" ? null : trimmed;
}

function amount(value: unknown): number | null | undefined {
  if (value === null || value === undefined) return null;
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function checkBrandProfileDraft(input: unknown): DraftCheck {
  if (!input || typeof input !== "object") return { ok: false, error: "That profile could not be read." };
  const d = input as Record<string, unknown>;

  const url = text(d.url, LIMITS.url);
  const name = text(d.name, LIMITS.name);
  const platform = text(d.platform, LIMITS.platform);
  const audience = text(d.audience, LIMITS.prose);
  const positioning = text(d.positioning, LIMITS.prose);
  const note = text(d.note, LIMITS.prose);
  if ([url, name, platform, audience, positioning, note].includes(undefined) || !platform) {
    return { ok: false, error: "The profile has a field that is missing, malformed or too long." };
  }

  if (typeof d.catalogueSource !== "string" || !CATALOGUE_SOURCES.has(d.catalogueSource)) {
    return { ok: false, error: "The profile has an unknown source." };
  }

  if (!Array.isArray(d.categories) || d.categories.length > LIMITS.categories) {
    return { ok: false, error: `A profile can have at most ${LIMITS.categories} categories.` };
  }
  const categories: string[] = [];
  for (const raw of d.categories) {
    const category = text(raw, LIMITS.category);
    if (category === undefined) return { ok: false, error: "A category is malformed or too long." };
    if (category && !categories.some((c) => c.toLowerCase() === category.toLowerCase())) categories.push(category);
  }

  const productCount = amount(d.productCount);
  const priceMin = amount(d.priceMin);
  const priceMax = amount(d.priceMax);
  if (productCount === undefined || priceMin === undefined || priceMax === undefined) {
    return { ok: false, error: "A count or price in the profile is not a valid number." };
  }
  if (productCount !== null && (!Number.isInteger(productCount) || productCount > LIMITS.count)) {
    return { ok: false, error: "The product count is not valid." };
  }
  if (priceMin !== null && priceMax !== null && priceMin > priceMax) {
    return { ok: false, error: "The lowest price is higher than the highest price." };
  }

  let currency: string | null = null;
  if (d.currency !== null && d.currency !== undefined) {
    if (typeof d.currency !== "string" || !/^[A-Za-z]{3}$/.test(d.currency.trim())) {
      return { ok: false, error: "The currency must be a three-letter code." };
    }
    currency = d.currency.trim().toUpperCase();
  }

  return {
    ok: true,
    draft: {
      url: url ?? null,
      name: name ?? null,
      platform,
      catalogueSource: d.catalogueSource as BrandProfileDraft["catalogueSource"],
      categories,
      productCount,
      priceMin,
      priceMax,
      currency,
      audience: audience ?? null,
      positioning: positioning ?? null,
      note: note ?? "",
    },
  };
}

/**
 * A brand name from the model, or null when it is really a placeholder.
 *
 * The profile schema reuses one instruction across fields ("say it is unclear
 * rather than guessing"), and the model sometimes applies it to the name too,
 * returning "Unclear from the available data" for a business that never gave
 * one. Stored as it is, that becomes the brand's name on every screen.
 */
export function cleanBrandName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  if (!name) return null;
  // The whole string has to be a placeholder phrase, not merely start like one:
  // "Unclear Skies Co" is a brand, "Unclear from the available data" is not.
  if (
    /^(unclear|unknown|not (given|provided|stated|specified|available)|no name( (given|provided))?|n\/a|none|unnamed|untitled)(\s+(from|in|given|provided|stated|specified|available)\b.*)?[.!]?$/i.test(
      name,
    )
  ) {
    return null;
  }
  return name;
}
