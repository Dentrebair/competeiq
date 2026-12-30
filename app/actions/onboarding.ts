"use server";

import { revalidatePath } from "next/cache";

import { addCompetitor } from "@/app/actions/competitors";
import type { ScopeInput } from "@/lib/monitoring-scope";
import { isGeminiConfigured } from "@/lib/gemini";
import { aiSpendingStop, meteredJson } from "@/lib/ai-usage";
import { getBrand, requireUser } from "@/lib/dal";
import { checkMerchantProfile, isSelling } from "@/lib/merchant-profile";
import {
  fetchPageText,
  listShopifyProducts,
  normaliseStoreUrl,
  readStore,
  type CatalogueSource,
  type ListedProduct,
  type StoreRead,
} from "@/lib/store-reader";
import { isKnownSignalType, isSignalLive, type SignalType } from "@/lib/signals";
import {
  checkBrandProfileDraft,
  cleanBrandName,
  MAX_BRAND_CONTEXT_CHARS,
} from "@/lib/brand-profile-draft";
import { MAX_DESCRIPTION_CHARS, MAX_URL_CHARS } from "@/lib/store-input";
import { createClient } from "@/lib/supabase/server";
import type { CompetitorSuggestion } from "@/lib/types/database";
import { userError } from "@/lib/user-messages";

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

  if (rawUrl.length > MAX_URL_CHARS) {
    return { ok: false, error: "That web address is too long." };
  }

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
  if (!isGeminiConfigured()) {
    return {
      ok: true,
      draft: {
        ...base,
        note: `${read.note} Audience and positioning were not filled in because GEMINI_API_KEY is not set.`,
      },
    };
  }

  const supabase = await createClient();
  const stop = await aiSpendingStop(supabase);
  if (stop) return { ok: true, draft: { ...base, note: `${read.note} Audience and positioning were not filled in. ${stop.error}` } };

  try {
    const parsed = await meteredJson<{
      name: string;
      categories: string[];
      audience: string;
      positioning: string;
    }>(supabase, "store_reading", await interpretationInput(read), INTERPRETATION_SCHEMA, {
      system: INTERPRETATION_SYSTEM,
      thinking: "low",
      maxOutputTokens: 4000,
    });

    return {
      ok: true,
      draft: {
        ...base,
        name: cleanBrandName(parsed.name) ?? base.name,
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
  if (description.length > MAX_DESCRIPTION_CHARS) {
    return { ok: false, error: `Keep the description under ${MAX_DESCRIPTION_CHARS} characters.` };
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
    note: "No website yet. This profile is based entirely on what you described.",
  };

  if (!isGeminiConfigured()) {
    return {
      ok: true,
      draft: {
        ...base,
        note: `${base.note} Categories, audience and positioning were not filled in because GEMINI_API_KEY is not set.`,
      },
    };
  }

  const supabase = await createClient();
  const stop = await aiSpendingStop(supabase);
  if (stop) return { ok: true, draft: { ...base, note: `${base.note} Categories, audience and positioning were not filled in. ${stop.error}` } };

  try {
    const parsed = await meteredJson<{
      name: string;
      categories: string[];
      audience: string;
      positioning: string;
    }>(supabase, "store_reading", description, INTERPRETATION_SCHEMA, {
      system: DESCRIPTION_SYSTEM,
      thinking: "low",
      maxOutputTokens: 4000,
    });

    return {
      ok: true,
      draft: {
        ...base,
        name: cleanBrandName(parsed.name),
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

  const checked = checkBrandProfileDraft(draft);
  if (!checked.ok) return { ok: false, error: checked.error };
  draft = checked.draft;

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

  const { data: existing } = await supabase.from("brand_profile").select("id, stage").limit(1).maybeSingle();

  // A description would clear the address of a store that is live, which is the one
  // thing its stage says it has.
  if (!draft.url && isSelling(existing?.stage ?? null)) {
    return { ok: false, error: "You told us your store is live, so enter its web address instead of a description." };
  }

  const { error } = existing
    ? await supabase.from("brand_profile").update(fields).eq("id", (existing as { id: string }).id)
    : await supabase.from("brand_profile").insert(fields);

  if (error) return { ok: false, error: userError("save_brand_profile_failed", error.message, "Couldn't save your store details. Try again.") };

  revalidatePath("/");
  revalidatePath("/competitors");
  return { ok: true };
}

/**
 * Save what the owner said about their business (supabase/31). Complete or not at
 * all: half-answered, "never discount" and "clear stock" would read as the whole story.
 */
export async function saveMerchantProfile(input: unknown): Promise<{ ok: boolean; error?: string }> {
  await requireUser();

  const checked = checkMerchantProfile(input);
  if (!checked.ok) return { ok: false, error: checked.error };
  const { profile } = checked;

  const supabase = await createClient();
  const failed = (message: string) => ({
    ok: false,
    error: userError("save_merchant_profile_failed", message, "Couldn't save your answers. Try again."),
  });

  const { data: existing, error: readError } = await supabase
    .from("brand_profile")
    .select("id, url")
    .limit(1)
    .maybeSingle();
  if (readError) return failed(readError.message);
  if (isSelling(profile.stage) && !existing?.url) {
    return { ok: false, error: "Verify your store address first." };
  }

  const { error } = existing
    ? await supabase.from("brand_profile").update(profile).eq("id", existing.id)
    : await supabase.from("brand_profile").insert({ url: null, catalogue_source: "described", ...profile });
  if (error) return failed(error.message);

  revalidatePath("/");
  revalidatePath("/store-setup");
  return { ok: true };
}

export type OwnProductsResult =
  | { ok: true; products: ListedProduct[]; mayHaveMore: boolean }
  | { ok: false; error: string };

/** The owner's own products to choose from, read only when they ask. Uses the saved address, not one from the browser. */
export async function listOwnProducts(): Promise<OwnProductsResult> {
  await requireUser();

  const supabase = await createClient();
  const { data, error } = await supabase.from("brand_profile").select("url").limit(1).maybeSingle();
  if (error) {
    return { ok: false, error: userError("list_own_products_failed", error.message, "Couldn't load your store. Try again.") };
  }
  if (!data?.url) return { ok: false, error: "Verify your store address first." };

  const list = await listShopifyProducts(data.url);
  return list
    ? { ok: true, ...list }
    : { ok: false, error: "We couldn't read a product list from your store. Add your main products by name instead." };
}

const ANSWER_FIELDS = ["margin_limits", "stock_constraints", "target_customer"] as const;

/** Save operator-authored business goals and context without a store re-read overwriting them. */
export async function saveBusinessContext(
  formData: FormData,
): Promise<{ ok: boolean; error?: string }> {
  await requireUser();

  const priorities = formData.get("priorities");
  const notes = formData.get("notes");
  if (
    (priorities !== null && typeof priorities !== "string") ||
    (notes !== null && typeof notes !== "string")
  ) {
    return { ok: false, error: "Business details must be text." };
  }

  // The three follow-up answers (28). Only fields the form sent are written, so a
  // caller that does not send them leaves what is saved untouched.
  const answers: Partial<Record<(typeof ANSWER_FIELDS)[number], string | null>> = {};
  for (const field of ANSWER_FIELDS) {
    if (!formData.has(field)) continue;
    const value = formData.get(field);
    if (typeof value !== "string") return { ok: false, error: "Business details must be text." };
    answers[field] = value.trim() || null;
  }

  const cleanPriorities = typeof priorities === "string" ? priorities.trim() : "";
  const cleanNotes = typeof notes === "string" ? notes.trim() : "";
  if (
    cleanPriorities.length > MAX_BRAND_CONTEXT_CHARS ||
    cleanNotes.length > MAX_BRAND_CONTEXT_CHARS ||
    Object.values(answers).some((value) => (value?.length ?? 0) > MAX_BRAND_CONTEXT_CHARS)
  ) {
    return {
      ok: false,
      error: `Keep each business detail under ${MAX_BRAND_CONTEXT_CHARS} characters.`,
    };
  }

  const supabase = await createClient();
  const { data: existing, error: readError } = await supabase
    .from("brand_profile")
    .select("id")
    .limit(1)
    .maybeSingle();

  if (readError) {
    console.error(JSON.stringify({ event: "save_business_context_failed", stage: "read", error: readError.message }));
    return { ok: false, error: userError("save_brand_profile_failed", readError.message, "Couldn't save your business details. Try again.") };
  }

  if (!existing && !cleanPriorities && !cleanNotes && !Object.values(answers).some(Boolean)) {
    return { ok: false, error: "Add business priorities or other context before saving." };
  }

  const write = existing
    ? await supabase
        .from("brand_profile")
        .update({ priorities: cleanPriorities || null, notes: cleanNotes || null, ...answers })
        .eq("id", existing.id)
    : await supabase.from("brand_profile").insert({
        url: null,
        catalogue_source: "described",
        priorities: cleanPriorities || null,
        notes: cleanNotes || null,
        ...answers,
      });

  if (write?.error) {
    console.error(JSON.stringify({ event: "save_business_context_failed", stage: "write", error: write.error.message }));
    return { ok: false, error: userError("save_brand_profile_failed", write.error.message, "Couldn't save your business details. Try again.") };
  }

  revalidatePath("/");
  revalidatePath("/store-setup");
  return { ok: true };
}

/** Turn a suggestion into a monitored competitor, reusing the normal add path. */
async function acceptSuggestion(
  id: string,
  signals: SignalType[],
  products: ScopeInput,
): Promise<{ ok: boolean; error?: string; warning?: string }> {
  await requireUser();

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("competitor_suggestions")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (error) return { ok: false, error: userError("read_suggestion_failed", error.message, "Couldn't load that suggestion. Try again.") };
  if (!data) return { ok: false, error: "That suggestion is no longer available." };

  const suggestion = data as CompetitorSuggestion;

  // Reuse addCompetitor rather than inserting directly: it seeds the signal
  // configs and sets the pg-boss schedule. A competitor created any
  // other way is a row that never gets scraped.
  const form = new FormData();
  form.set("name", suggestion.name);
  form.set("url", suggestion.url);
  for (const signal of signals) form.append("signals", signal);
  form.set("products", products.choice);
  form.set("products_custom", products.custom);
  form.set("products_links", products.links);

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
 * Sequential, not parallel: every add re-checks the competitor limit against the
 * count, and racing them would let more than the limit through. A failure on one
 * does not stop the rest, and each result is reported separately so the screen
 * can show exactly which were added.
 */
export async function addSuggestedCompetitors(
  selections: { id: string; signals: string[]; products: ScopeInput }[],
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
    // Everything else about the choice needs the store's address, so addCompetitor checks it.
    if (!selection.products?.choice) {
      return { ok: false, error: "Choose how many products to monitor for each competitor.", results: [] };
    }
  }

  const supabase = await createClient();
  const { count } = await supabase.from("competitors").select("id", { count: "exact", head: true });
  const limit = (await getBrand())?.maxCompetitors ?? 0;
  const open = Math.max(0, limit - (count ?? 0));

  if (selections.length > open) {
    return {
      ok: false,
      error:
        open === 0
          ? `You have reached your limit of ${limit} competitors.`
          : `You can add ${open} more ${open === 1 ? "competitor" : "competitors"}.`,
      results: [],
    };
  }

  const results: AddSuggestedResult[] = [];
  for (const selection of selections) {
    const outcome = await acceptSuggestion(selection.id, selection.signals as SignalType[], selection.products);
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

  if (error) return { ok: false, error: userError("dismiss_suggestion_failed", error.message, "Couldn't dismiss that. Try again.") };
  return { ok: true };
}
