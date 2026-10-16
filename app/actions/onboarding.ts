"use server";

import { revalidatePath } from "next/cache";

import { addCompetitor } from "@/app/actions/competitors";
import {
  ANALYSIS_MODEL,
  anthropic,
  isAnthropicConfigured,
  textFromMessage,
} from "@/lib/anthropic";
import { requireUser } from "@/lib/dal";
import { MIN_MATCH_PCT, matchScore, type ModelFit } from "@/lib/competitor-match";
import { MAX_SUGGESTIONS, MIN_STRONG_MATCHES, STRONG_MATCH_PCT } from "@/lib/discovery-config";
import { checkShopifyCompat, type CompatResult } from "@/lib/store-compat";
import {
  fetchPageText,
  isPipelineMonitorable,
  normaliseStoreUrl,
  readStore,
  type CatalogueSource,
  type StoreRead,
} from "@/lib/store-reader";
import { isKnownSignalType, isSignalLive, type SignalType } from "@/lib/signals";
import { classifyStoreInput } from "@/lib/store-input";
import { createClient } from "@/lib/supabase/server";
import { FREE_TIER_MAX_COMPETITORS } from "@/lib/tier";
import type { BrandProfile, CompetitorSuggestion } from "@/lib/types/database";

/**
 * Onboarding: learn the operator's business from one URL, then propose
 * competitors worth monitoring.
 *
 * This replaces the profile form nobody fills in. The catalogue is read from the
 * store itself (lib/store-reader.ts), the softer things are inferred, and the
 * operator confirms — a thirty-second review rather than ten empty fields.
 *
 * The tier the read landed on travels with the data all the way into the
 * database, because it changes what everything downstream is entitled to assert.
 * At `confirmed` the price band is fact; at `inferred` it is a guess, and a
 * recommendation built on it needs to say so.
 */

export interface BrandProfileDraft {
  /** Null when there is no website — see readStoreDraftFromDescription. */
  url: string | null;
  name: string | null;
  platform: string;
  catalogueSource: CatalogueSource;
  categories: string[];
  productCount: number | null;
  priceMin: number | null;
  priceMax: number | null;
  currency: string | null;
  audience: string | null;
  positioning: string | null;
  /** What the read did, in one line. Belongs on the review screen. */
  note: string;
}

export type DraftResult =
  | { ok: true; draft: BrandProfileDraft }
  | { ok: false; error: string };

/**
 * Cleaned-up interpretation of a store.
 *
 * `categories` is regenerated rather than passed through, and that is not
 * cosmetic. A real Shopify feed hands back tags like "Website Exclusive Sale",
 * "National Coffee Day" and "Merch" mixed in with genuine product categories —
 * verified on a live store while building this. Writing that list into the
 * profile means every later prompt reasons about "National Coffee Day" as though
 * it were a product line.
 */
const INTERPRETATION_SCHEMA = {
  type: "object",
  properties: {
    name: {
      type: "string",
      description:
        "The brand's name as customers would say it. If the provided name is already clean, return it unchanged.",
    },
    categories: {
      type: "array",
      items: { type: "string" },
      description:
        "Real product categories only — what the brand sells. Discard promotional tags, seasonal campaign names, collection labels and merchandising flags from the candidate list. Prefer the words the brand itself uses. Empty array if the input does not support any. Limit to 8 maximum.",
    },
    audience: {
      type: "string",
      description:
        "One sentence on who buys from this brand, inferred from its range, prices and language. Say 'Unclear from the available data' rather than guessing when there is little to go on.",
    },
    positioning: {
      type: "string",
      description:
        "One or two sentences on how the brand positions itself — premium, value, specialist, mass-market — and what it competes on besides price.",
    },
  },
  required: ["name", "categories", "audience", "positioning"],
  additionalProperties: false,
} as const;

const INTERPRETATION_SYSTEM = `You read ecommerce storefront data and describe the business behind it.

You are given whatever could be read from a store — sometimes a full product feed,
sometimes a handful of product pages, sometimes only the text of the homepage.
Work from what is there.

Two rules:

- Do not invent. If the input does not tell you who the customer is, say it is
  unclear. A confident guess is worse than an admission, because everything
  downstream treats your answer as the brand's own description of itself.
- Separate products from promotions. Category candidates taken from a store's own
  tags are full of campaign names, sale flags and collection labels. Keep only
  what the brand actually sells.`;

/** What the model gets to look at, assembled from whichever tier answered. */
async function interpretationInput(read: StoreRead): Promise<string> {
  const lines: string[] = [];

  lines.push(`Store: ${read.url}`);
  lines.push(`Platform: ${read.platform}`);
  lines.push(`How this was read: ${read.source ?? "no machine-readable catalogue"}`);
  if (read.name) lines.push(`Name given by the platform: ${read.name}`);
  if (read.description) lines.push(`The store's own description: ${read.description}`);
  if (typeof read.productCount === "number") lines.push(`Products: ${read.productCount}`);
  if (read.priceMin !== null && read.priceMax !== null) {
    const unit = read.currency ? `${read.currency} ` : "";
    lines.push(`Prices seen: ${unit}${read.priceMin} to ${unit}${read.priceMax}`);
  }
  if (read.categories.length) {
    lines.push(`Category candidates (unfiltered, includes promotional tags): ${read.categories.join(", ")}`);
  }
  if (read.sampleTitles.length) {
    lines.push(`Sample products: ${read.sampleTitles.join(" · ")}`);
  }

  // Nothing structured came back, so read the homepage instead. Deliberately a
  // plain fetch rather than a web-search tool: one request, no tool loop, and
  // the call stays constrained to a JSON schema.
  if (!read.source) {
    const text = await fetchPageText(read.url);
    if (text) {
      lines.push("");
      lines.push("No catalogue could be read. Homepage text follows — infer from it:");
      lines.push(text);
    }
  }

  return lines.join("\n");
}

/**
 * Read a store and produce a draft profile. Saves nothing.
 *
 * Nothing is written until the operator confirms on the review screen — at the
 * lower tiers a fair amount of this is inference, and inference the user never
 * saw is how a product ends up confidently wrong about its own customer.
 */
export async function readStoreDraft(rawUrl: string): Promise<DraftResult> {
  await requireUser();

  const origin = normaliseStoreUrl(rawUrl);
  if (!origin) {
    return { ok: false, error: `"${rawUrl}" does not look like a web address.` };
  }

  const read = await readStore(origin.origin);
  if (!read) {
    return { ok: false, error: `"${rawUrl}" does not look like a web address.` };
  }

  // No answer at all — a typo, or a site that is down. Either way there is
  // nothing to review, so stop here rather than offering an empty draft.
  if (!read.reachable) {
    return { ok: false, error: read.note };
  }

  const base: BrandProfileDraft = {
    url: read.url,
    name: read.name,
    platform: read.platform,
    catalogueSource: read.source ?? "inferred",
    categories: read.categories,
    productCount: read.productCount,
    priceMin: read.priceMin,
    priceMax: read.priceMax,
    currency: read.currency,
    audience: null,
    positioning: null,
    note: read.note,
  };

  // Fails soft: without a key the operator gets the catalogue facts and fills in
  // the rest themselves. That is a worse review screen, not a broken one.
  if (!isAnthropicConfigured()) {
    return {
      ok: true,
      draft: {
        ...base,
        note: `${read.note} Audience and positioning were not filled in — ANTHROPIC_API_KEY is not set.`,
      },
    };
  }

  try {
    const message = await anthropic().messages.create({
      model: ANALYSIS_MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: INTERPRETATION_SCHEMA },
      },
      system: [
        { type: "text", text: INTERPRETATION_SYSTEM, cache_control: { type: "ephemeral" } },
      ],
      messages: [{ role: "user", content: await interpretationInput(read) }],
    });

    const text = textFromMessage(message);
    if (!text.ok) return { ok: true, draft: base };

    const parsed = JSON.parse(text.text) as {
      name: string;
      categories: string[];
      audience: string;
      positioning: string;
    };

    return {
      ok: true,
      draft: {
        ...base,
        name: parsed.name || base.name,
        categories: parsed.categories?.length ? parsed.categories : base.categories,
        audience: parsed.audience,
        positioning: parsed.positioning,
      },
    };
  } catch (error) {
    // The catalogue read already succeeded — losing the interpretation is a
    // degraded review screen, not a failed onboarding.
    console.error("[onboarding] interpretation failed:", error);
    return { ok: true, draft: base };
  }
}

const DESCRIPTION_SYSTEM = `You read a short, first-person description of an ecommerce business and turn it into a structured profile.

Two rules:

- Do not invent. If the description does not tell you the audience or how the
  business positions itself, say it is unclear rather than guessing — everything
  downstream treats your answer as fact.
- Keep any brand name exactly as given. Do not invent one if none is given.`;

/**
 * A draft for a business with no website at all — a few typed sentences
 * instead of a URL to read. Same review screen and same schema as
 * readStoreDraft, so the operator's experience differs only in what they typed
 * to get there; catalogueSource is 'described' rather than any of the tiers
 * readStore produces, since there is no catalogue to be more or less certain
 * about.
 */
export async function readStoreDraftFromDescription(rawDescription: string): Promise<DraftResult> {
  await requireUser();

  const description = rawDescription.trim();
  if (!description) {
    return { ok: false, error: "Describe your business in a few sentences first." };
  }

  const base: BrandProfileDraft = {
    url: null,
    name: null,
    platform: "none",
    catalogueSource: "described",
    categories: [],
    productCount: null,
    priceMin: null,
    priceMax: null,
    currency: null,
    audience: null,
    positioning: null,
    note: "No website yet — this profile is based entirely on what you described.",
  };

  if (!isAnthropicConfigured()) {
    return {
      ok: true,
      draft: {
        ...base,
        note: `${base.note} Categories, audience and positioning were not filled in — ANTHROPIC_API_KEY is not set.`,
      },
    };
  }

  try {
    const message = await anthropic().messages.create({
      model: ANALYSIS_MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: {
        effort: "medium",
        format: { type: "json_schema", schema: INTERPRETATION_SCHEMA },
      },
      system: [
        { type: "text", text: DESCRIPTION_SYSTEM, cache_control: { type: "ephemeral" } },
      ],
      messages: [{ role: "user", content: description }],
    });

    const text = textFromMessage(message);
    if (!text.ok) return { ok: true, draft: base };

    const parsed = JSON.parse(text.text) as {
      name: string;
      categories: string[];
      audience: string;
      positioning: string;
    };

    return {
      ok: true,
      draft: {
        ...base,
        name: parsed.name || null,
        categories: parsed.categories ?? [],
        audience: parsed.audience,
        positioning: parsed.positioning,
      },
    };
  } catch (error) {
    console.error("[onboarding] description interpretation failed:", error);
    return { ok: true, draft: base };
  }
}

/**
 * Save the reviewed draft. One row, updated in place.
 *
 * Read-then-write rather than an upsert on `singleton`: that column is not in the
 * app's INSERT grant (it exists only to enforce the one-row rule), and this way
 * there is no question about whether the conflict target needs to be present in
 * the payload.
 *
 * `priorities` and `notes` are never touched here — they are the operator's own
 * words, and re-reading the store must not overwrite them.
 */
export async function saveBrandProfile(
  draft: BrandProfileDraft,
): Promise<{ ok: boolean; error?: string }> {
  await requireUser();

  const supabase = await createClient();

  const fields = {
    url: draft.url,
    name: draft.name,
    platform: draft.platform,
    catalogue_source: draft.catalogueSource,
    categories: draft.categories,
    product_count: draft.productCount,
    price_min: draft.priceMin,
    price_max: draft.priceMax,
    currency: draft.currency,
    audience: draft.audience,
    positioning: draft.positioning,
    last_read_at: new Date().toISOString(),
  };

  const { data: existing } = await supabase.from("brand_profile").select("id").limit(1).maybeSingle();

  const { error } = existing
    ? await supabase.from("brand_profile").update(fields).eq("id", (existing as { id: string }).id)
    : await supabase.from("brand_profile").insert(fields);

  if (error) return { ok: false, error: error.message };

  revalidatePath("/");
  revalidatePath("/competitors");
  return { ok: true };
}

/* ==========================================================================
 * Competitor suggestions
 * ========================================================================== */

const CANDIDATE_SCHEMA = {
  type: "object",
  properties: {
    candidates: {
      type: "array",
      items: {
        type: "object",
        properties: {
          domain: {
            type: "string",
            description: "Bare domain, no scheme and no www. e.g. bonescoffee.com",
          },
          name: { type: "string" },
          rationale: {
            type: "string",
            description:
              "One sentence on why this brand competes with the operator's — what overlaps.",
          },
          fit: {
            type: "string",
            enum: ["none", "partial", "good", "strong"],
            description:
              "How closely this brand's customers overlap the operator's, as stated in the text. Use 'partial' if the text gives no rating.",
          },
        },
        required: ["domain", "name", "rationale", "fit"],
        additionalProperties: false,
      },
      description: "Up to 8 competitors maximum. Do not exceed this limit.",
    },
  },
  required: ["candidates"],
  additionalProperties: false,
} as const;

interface Candidate {
  domain: string;
  name: string;
  rationale: string;
  fit?: string;
}

const MODEL_FITS = new Set<string>(["none", "partial", "good", "strong"]);

function fitOf(candidate: Candidate): ModelFit {
  return candidate.fit && MODEL_FITS.has(candidate.fit) ? (candidate.fit as ModelFit) : "partial";
}

/** Bare domain, no scheme, no www, no trailing slash. */
function bareDomain(input: string): string {
  return input.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");
}

/** The profile, condensed to what a competitor search needs. */
function profileBrief(profile: BrandProfile): string {
  const lines = [`Brand: ${profile.name ?? profile.url ?? "the operator's business"}`];
  lines.push(profile.url ? `Store: ${profile.url}` : "Store: none — this business has no website yet.");
  if (profile.categories.length) lines.push(`Sells: ${profile.categories.join(", ")}`);
  if (profile.price_min !== null && profile.price_max !== null) {
    const unit = profile.currency ? `${profile.currency} ` : "";
    lines.push(`Price range: ${unit}${profile.price_min}–${unit}${profile.price_max}`);
  }
  if (profile.audience) lines.push(`Audience: ${profile.audience}`);
  if (profile.positioning) lines.push(`Positioning: ${profile.positioning}`);
  return lines.join("\n");
}

export interface SuggestionResult {
  ok: boolean;
  suggestions?: CompetitorSuggestion[];
  error?: string;
  /** Candidates that were proposed but could not be verified. Worth surfacing. */
  rejected?: { domain: string; reason: string }[];
  /** Verified stores scored under the display threshold, so the operator knows they were seen and set aside. */
  belowThreshold?: number;
  /** How many of the suggestions reached the strong-match bar. Null when nothing was scored. */
  strongMatches?: number | null;
}

/** How many searches discovery will spend looking for enough strong matches. */
const MAX_SEARCH_ROUNDS = 3;

/**
 * Propose competitors from a search prompt, then prove each one before
 * offering it. Shared by both entry points: onboarding's "who you might want
 * to watch" and the Add Competitor fallback when a typed-in URL cannot be
 * monitored.
 *
 * Two model calls rather than one, deliberately. Finding competitors needs web
 * search; constraining an answer to a JSON schema is cleanest without tools in
 * play. So: search first and let it answer in prose, then extract that prose into
 * structure in a second, tool-free call.
 *
 * Then the part that actually determines whether a suggestion is worth showing:
 * every candidate is fetched, and only Shopify stores our own pipeline can
 * actually scrape are kept (`isPipelineMonitorable`) — a WooCommerce or
 * blog-shaped result is real evidence of a real business, but suggesting it
 * here would recreate the exact "added, then never produces a signal" failure
 * this whole flow exists to prevent.
 */
async function findCandidates(
  searchPrompt: string,
): Promise<{ ok: true; candidates: Candidate[] } | { ok: false; error: string }> {
  let prose: string;
  try {
    const search = await anthropic().messages.create({
      model: ANALYSIS_MODEL,
      max_tokens: 16000,
      thinking: { type: "adaptive" },
      output_config: { effort: "high" },
      tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 6 }],
      messages: [{ role: "user", content: searchPrompt }],
    });

    const text = textFromMessage(search);
    if (!text.ok) return { ok: false, error: text.error };
    prose = text.text;
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    return { ok: false, error: `Competitor search failed: ${detail}` };
  }

  try {
    const extraction = await anthropic().messages.create({
      model: ANALYSIS_MODEL,
      max_tokens: 8000,
      output_config: {
        effort: "low",
        format: { type: "json_schema", schema: CANDIDATE_SCHEMA },
      },
      messages: [
        {
          role: "user",
          content: `Extract every competitor named below into structured form. Do not add any that are not mentioned.\n\n${prose}`,
        },
      ],
    });

    const text = textFromMessage(extraction);
    if (!text.ok) return { ok: false, error: text.error };
    const parsed = JSON.parse(text.text) as { candidates: Candidate[] };
    return { ok: true, candidates: parsed.candidates ?? [] };
  } catch (error) {
    const detail = error instanceof Error ? error.message : "unknown error";
    return { ok: false, error: `Could not read the search result: ${detail}` };
  }
}

type Evaluated =
  | { kind: "rejected"; domain: string; reason: string }
  | { kind: "kept"; row: SuggestionRow };

type SuggestionRow = Pick<
  CompetitorSuggestion,
  | "domain"
  | "name"
  | "url"
  | "platform"
  | "verified"
  | "evidence"
  | "rationale"
  | "status"
  | "match_score"
  | "match_breakdown"
  | "compat"
>;

/** Prove one candidate is a store the pipeline can read, then score it against the operator's brand. */
async function evaluateCandidate(
  candidate: Candidate,
  profile: BrandProfile | null,
): Promise<Evaluated> {
  const read = await readStore(candidate.domain);
  if (!read) return { kind: "rejected", domain: candidate.domain, reason: "Could not be reached." };

  if (!isPipelineMonitorable(read)) {
    return {
      kind: "rejected",
      domain: candidate.domain,
      reason: read.reachable
        ? `${read.note} Not a Shopify store, so it can't be monitored yet.`
        : read.note,
    };
  }

  // A failed check is a warning, not a verdict: our own network failing says
  // nothing certain about the store.
  let compat: CompatResult;
  try {
    compat = await checkShopifyCompat(read.url);
  } catch {
    compat = {
      status: "warning",
      reasons: ["The store could not be checked from our network."],
      evidence: null,
      checkedAt: new Date().toISOString(),
    };
  }

  if (compat.status === "blocked") {
    return { kind: "rejected", domain: candidate.domain, reason: compat.reasons[0] ?? "Cannot be monitored." };
  }

  const match = profile
    ? matchScore(
        profile,
        {
          categories: read.categories,
          titles: read.sampleTitles,
          priceMin: read.priceMin,
          priceMax: read.priceMax,
          currency: read.currency,
        },
        fitOf(candidate),
      )
    : null;

  return {
    kind: "kept",
    row: {
      domain: read.domain,
      name: read.name ?? candidate.name,
      url: read.url,
      platform: read.platform,
      verified: true,
      evidence: {
        platform: read.platform,
        product_count: read.productCount ?? undefined,
        price_min: read.priceMin ?? undefined,
        price_max: read.priceMax ?? undefined,
        currency: read.currency ?? undefined,
        overlapping_categories: read.categories.slice(0, 5),
      },
      rationale: candidate.rationale,
      status: match && match.score < MIN_MATCH_PCT ? "filtered" : "suggested",
      match_score: match?.score ?? null,
      match_breakdown: match?.parts ?? [],
      compat,
    },
  };
}

/**
 * Propose competitors, prove each is a store we can monitor, score it against
 * the operator's brand, and keep going until there are enough worth showing.
 *
 * Two model calls per round rather than one, deliberately. Finding competitors
 * needs web search; constraining an answer to a JSON schema is cleanest without
 * tools in play. So: search first and let it answer in prose, then extract that
 * prose into structure in a second, tool-free call.
 *
 * Then the part that determines whether a suggestion is worth showing: every
 * candidate is fetched, only Shopify stores our pipeline can scrape survive
 * (`isPipelineMonitorable`), and a password page or missing feed is rejected up
 * front (`checkShopifyCompat`). A WooCommerce or blog-shaped result is real
 * evidence of a real business, but suggesting it would recreate the "added,
 * then never produces a signal" failure this whole flow exists to prevent.
 *
 * Because most candidates a model names are not Shopify, one search rarely
 * yields eight, so it searches again — excluding everything already seen — up
 * to `maxRounds` times. `profile` is null for the Add Competitor fallback,
 * which asks for substitutes of a specific site rather than for the operator's
 * own competitors; those are left unscored and unfiltered.
 */
async function searchAndVerifyCompetitors(
  promptFor: (excludedDomains: string[]) => string,
  excluded: Set<string>,
  profile: BrandProfile | null,
  maxRounds: number,
): Promise<SuggestionResult> {
  const supabase = await createClient();

  const seen = new Set(excluded);
  const kept: SuggestionRow[] = [];
  const rejected: { domain: string; reason: string }[] = [];

  // Enough means enough *strong* matches, not enough names: three 45% stores
  // are a worse answer than two 90% ones, so mediocre results keep the search
  // going (up to maxRounds) rather than ending it. Unscored runs (no profile to
  // compare with) can only count, so they stop at the maximum.
  const enough = () => {
    const open = kept.filter((row) => row.status === "suggested");
    if (open.length >= MAX_SUGGESTIONS) return true;
    if (!profile) return false;
    return open.filter((row) => (row.match_score ?? 0) >= STRONG_MATCH_PCT).length >= MIN_STRONG_MATCHES;
  };

  for (let round = 1; round <= maxRounds; round++) {
    if (enough()) break;

    const found = await findCandidates(promptFor([...seen]));
    if (!found.ok) {
      // A later round failing should not discard what earlier rounds found.
      if (round === 1) return { ok: false, error: found.error };
      break;
    }

    const fresh = found.candidates.filter((candidate) => {
      const domain = bareDomain(candidate.domain);
      return domain && !seen.has(domain);
    });
    if (!fresh.length) break;
    for (const candidate of fresh) seen.add(bareDomain(candidate.domain));

    // Each is a handful of requests to someone else's site, so the reader's own
    // timeouts bound this rather than an outer deadline.
    const evaluated = await Promise.all(fresh.map((candidate) => evaluateCandidate(candidate, profile)));
    for (const result of evaluated) {
      if (result.kind === "rejected") rejected.push({ domain: result.domain, reason: result.reason });
      else kept.push(result.row);
    }
  }

  if (!kept.length) return { ok: true, suggestions: [], rejected, belowThreshold: 0, strongMatches: profile ? 0 : null };

  const { data: saved, error } = await supabase
    .from("competitor_suggestions")
    .upsert(kept, { onConflict: "domain" })
    .select();

  if (error) return { ok: false, error: error.message };

  const rows = (saved ?? []) as CompetitorSuggestion[];
  const shown = rows
    .filter((row) => row.status === "suggested")
    .sort((a, b) => (b.match_score ?? -1) - (a.match_score ?? -1))
    .slice(0, MAX_SUGGESTIONS);

  return {
    ok: true,
    suggestions: shown,
    rejected,
    belowThreshold: rows.filter((row) => row.status === "filtered").length,
    strongMatches: profile ? shown.filter((row) => (row.match_score ?? 0) >= STRONG_MATCH_PCT).length : null,
  };
}

function withExclusions(prompt: string, excludedDomains: string[]): string {
  return excludedDomains.length
    ? `${prompt}\n\nDo not propose any of these, they are already known: ${excludedDomains.join(", ")}`
    : prompt;
}

/** Who the operator's own business competes with — driven by their brand profile. */
export async function suggestCompetitors(): Promise<SuggestionResult> {
  await requireUser();

  if (!isAnthropicConfigured()) {
    return { ok: false, error: "Competitor suggestions need ANTHROPIC_API_KEY. You can still add competitors by hand." };
  }

  const supabase = await createClient();

  const [{ data: profileRow }, { data: existing }, { data: seen }] = await Promise.all([
    supabase.from("brand_profile").select("*").limit(1).maybeSingle(),
    supabase.from("competitors").select("domain"),
    supabase.from("competitor_suggestions").select("domain"),
  ]);

  const profile = profileRow as BrandProfile | null;
  if (!profile) {
    return { ok: false, error: "Read your store first — suggestions are based on what you sell." };
  }

  // Never re-propose something already monitored or already dismissed. A product
  // that keeps suggesting the site you rejected reads as not listening.
  const excluded = new Set<string>([
    ...(profile.url ? [bareDomain(profile.url)] : []),
    ...((existing ?? []) as { domain: string }[]).map((row) => row.domain),
    ...((seen ?? []) as { domain: string }[]).map((row) => row.domain),
  ]);

  return searchAndVerifyCompetitors(
    (excludedDomains) =>
      withExclusions(
        `Find direct competitors for this ecommerce brand — other online stores selling comparable products to comparable customers.

${profileBrief(profile)}

Look for brands that genuinely overlap on what they sell and who they sell to, not
merely the biggest names in the category. A giant marketplace is not a useful
competitor for a small brand.

This product can only monitor stores built on Shopify, so strongly prefer independent
direct-to-consumer brands that run their own Shopify storefront.

Name up to eight, each with its website domain and one sentence on what overlaps.
For each, also state how closely its customers overlap this brand's, as exactly one of:
none, partial, good, strong.`,
        excludedDomains,
      ),
    excluded,
    profile,
    MAX_SEARCH_ROUNDS,
  );
}

/**
 * One box, either kind of input: read the operator's own business from a web
 * address or a description, save it as their brand profile, and find
 * competitors for it. The Overview's quick check and Store Setup share this
 * engine; only the screen around it differs.
 *
 * It saves the profile because discovery is driven by the saved profile, same
 * as Store Setup — so a check from the Overview also updates "your store".
 */
export async function discoverFromInput(
  raw: string,
): Promise<SuggestionResult & { mode?: "url" | "description" }> {
  await requireUser();

  const kind = classifyStoreInput(raw);
  if (kind === "empty") {
    return { ok: false, error: "Enter your website address, or describe your business." };
  }

  const draft = kind === "url" ? await readStoreDraft(raw.trim()) : await readStoreDraftFromDescription(raw);
  if (!draft.ok) return { ok: false, error: draft.error };

  const saved = await saveBrandProfile(draft.draft);
  if (!saved.ok) return { ok: false, error: saved.error ?? "Could not save your store profile." };

  return { ...(await suggestCompetitors()), mode: kind };
}

/**
 * Who else to try, when the site an operator just typed into "Add competitor"
 * turned out unreachable or not on Shopify.
 *
 * Keyed on the failed attempt itself, not the operator's own brand profile —
 * "kfc.com won't work, try mcdonalds.com or burgerking.com" is a same-category
 * substitution, a different question from "who competes with my own store".
 */
export async function suggestAlternativesFor(
  failedName: string,
  failedUrl: string,
): Promise<SuggestionResult> {
  await requireUser();

  if (!isAnthropicConfigured()) {
    return { ok: false, error: "Competitor suggestions need ANTHROPIC_API_KEY." };
  }

  const supabase = await createClient();

  const [{ data: existing }, { data: seen }] = await Promise.all([
    supabase.from("competitors").select("domain"),
    supabase.from("competitor_suggestions").select("domain"),
  ]);

  const excluded = new Set<string>([
    bareDomain(failedUrl),
    ...((existing ?? []) as { domain: string }[]).map((row) => row.domain),
    ...((seen ?? []) as { domain: string }[]).map((row) => row.domain),
  ]);

  // Unscored and a single round, as before: this asks for substitutes of one
  // specific site, not for the operator's own competitors, so a score against
  // their brand profile would hide valid answers.
  return searchAndVerifyCompetitors(
    (excludedDomains) =>
      withExclusions(
        `"${failedName}" (${bareDomain(failedUrl)}) cannot be added as a monitored competitor here — it is either unreachable or does not run its storefront on Shopify, which is the only platform this product can currently monitor.

Find direct competitors — brands in the exact same specific product category, selling to
genuinely comparable customers, who run their own Shopify store. Favor close, same-category
substitutes (for a fried-chicken chain, other fried-chicken or burger chains — not a pizza
chain) over merely the biggest names in the broader industry.

Name up to eight, each with its website domain and one sentence on what overlaps.
For each, also state how closely its customers overlap, as exactly one of:
none, partial, good, strong.`,
        excludedDomains,
      ),
    excluded,
    null,
    1,
  );
}

/** Turn a suggestion into a monitored competitor, reusing the normal add path. */
export async function acceptSuggestion(
  id: string,
  signals?: SignalType[],
): Promise<{ ok: boolean; error?: string; warning?: string }> {
  await requireUser();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("competitor_suggestions")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) return { ok: false, error: error.message };
  if (!data) return { ok: false, error: "That suggestion no longer exists." };

  const suggestion = data as CompetitorSuggestion;

  // Reuse addCompetitor rather than inserting directly: it seeds all seven
  // signal configs and pushes the schedule to n8n. A competitor created any
  // other way is a row that never gets scraped.
  const form = new FormData();
  form.set("name", suggestion.name);
  form.set("url", suggestion.url);
  // Which signals to monitor. Left off, addCompetitor keeps its default of all.
  for (const signal of signals ?? []) form.append("signals", signal);

  const result = await addCompetitor({ ok: false, error: null, warning: null }, form);

  if (!result.ok) return { ok: false, error: result.error ?? "Could not add that competitor." };

  await supabase.from("competitor_suggestions").update({ status: "accepted" }).eq("id", id);

  revalidatePath("/competitors");
  return { ok: true, warning: result.warning ?? undefined };
}

/** Dismiss. The row stays so the same site is never proposed again. */
export interface AddSuggestedResult {
  id: string;
  ok: boolean;
  error?: string;
  warning?: string;
}

/**
 * Add several chosen suggestions at once, each with its own chosen signals.
 *
 * Sequential, not parallel: every add re-checks the free-tier limit against the
 * count, and racing them would let more than the limit through. A failure on one
 * does not stop the rest, and each result is reported separately so the screen
 * can show exactly which were added.
 */
export async function addSuggestedCompetitors(
  selections: { id: string; signals: string[] }[],
): Promise<{ ok: boolean; error?: string; results: AddSuggestedResult[] }> {
  await requireUser();

  if (selections.length === 0) {
    return { ok: false, error: "Choose at least one competitor.", results: [] };
  }

  for (const selection of selections) {
    const valid = selection.signals.length > 0 && selection.signals.every((s) => isKnownSignalType(s) && isSignalLive(s));
    if (!valid) {
      return { ok: false, error: "Choose at least one signal to monitor for each competitor.", results: [] };
    }
  }

  const supabase = await createClient();
  const { count } = await supabase.from("competitors").select("id", { count: "exact", head: true });
  const open = Math.max(0, FREE_TIER_MAX_COMPETITORS - (count ?? 0));

  if (selections.length > open) {
    return {
      ok: false,
      error:
        open === 0
          ? `You have reached the free-tier limit of ${FREE_TIER_MAX_COMPETITORS} competitors.`
          : `You can add ${open} more ${open === 1 ? "competitor" : "competitors"} on the free tier.`,
      results: [],
    };
  }

  const results: AddSuggestedResult[] = [];
  for (const selection of selections) {
    const outcome = await acceptSuggestion(selection.id, selection.signals as SignalType[]);
    results.push({ id: selection.id, ...outcome });
  }

  revalidatePath("/competitors");
  return { ok: results.every((r) => r.ok), results };
}

export async function dismissSuggestion(id: string): Promise<{ ok: boolean; error?: string }> {
  await requireUser();

  const supabase = await createClient();
  const { error } = await supabase
    .from("competitor_suggestions")
    .update({ status: "dismissed" })
    .eq("id", id);

  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
