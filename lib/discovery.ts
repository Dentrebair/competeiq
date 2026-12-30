import { MIN_MATCH_PCT, matchScore, type ModelFit } from "@/lib/competitor-match";
import { EXPECTED_SEARCHES, type createProgress } from "@/lib/discovery-progress";
import type { DiscoveryFrame, DiscoveryStage } from "@/lib/discovery-frames";
import { MAX_SUGGESTIONS, MIN_STRONG_MATCHES, STRONG_MATCH_PCT } from "@/lib/discovery-config";
import { meteredStream } from "@/lib/ai-usage";
import { thoughtTitle } from "@/lib/gemini";
import { checkShopifyCompat, type CompatResult } from "@/lib/store-compat";
import { isPipelineMonitorable, readStore } from "@/lib/store-reader";
import type { createClient } from "@/lib/supabase/server";
import type { BrandProfile, CompetitorSuggestion } from "@/lib/types/database";
import { ShownError } from "@/lib/user-messages";

/**
 * Competitor discovery: find candidates on the web, prove each is a Shopify store
 * the pipeline can read, score it against the operator's brand, and keep going
 * until there are enough strong matches.
 *
 * It reports what it is doing as it does it (`emit`), because a round takes about
 * 45 seconds and three of them are possible. After every round the best open
 * suggestions are saved and sent, so there is something to read long before the
 * end, and a caller that stops early keeps everything found so far.
 *
 * One call per round does both jobs, searching the web and answering in structure.
 * It used to be two (search into prose, then a second call to extract the prose),
 * which cost 7 to 10 seconds a round and a failure point for nothing.
 *
 * Only Shopify stores survive (`isPipelineMonitorable`), and a password page is
 * refused up front (`checkShopifyCompat`): a WooCommerce or blog-shaped result is
 * real evidence of a real business, but suggesting it would recreate the "added,
 * then never produces a signal" failure this whole flow exists to prevent.
 */

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Progress = ReturnType<typeof createProgress>;

export const CANDIDATE_SCHEMA = {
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
            description: "One sentence on why this brand competes with the operator's — what overlaps.",
          },
          fit: {
            type: "string",
            enum: ["none", "partial", "good", "strong"],
            description:
              "How closely this brand's customers overlap the operator's: none, partial, good or strong.",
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

export function fitOf(candidate: Pick<Candidate, "fit">): ModelFit {
  return candidate.fit && MODEL_FITS.has(candidate.fit) ? (candidate.fit as ModelFit) : "partial";
}

/** Bare domain, no scheme, no www, no trailing slash. */
export function bareDomain(input: string): string {
  return input.replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/$/, "");
}

/** The profile, condensed to what a competitor search needs. */
export function profileBrief(profile: BrandProfile): string {
  const lines = [`Brand: ${profile.name ?? profile.url ?? "the operator's business"}`];
  lines.push(profile.url ? `Store: ${profile.url}` : "Store: none — this business has no website yet.");
  if (profile.categories.length) lines.push(`Sells: ${profile.categories.join(", ")}`);
  if (profile.price_min !== null && profile.price_max !== null) {
    const unit = profile.currency ? `${profile.currency} ` : "";
    lines.push(`Price range: ${unit}${profile.price_min}–${unit}${profile.price_max}`);
  }
  if (profile.target_niche) lines.push(`Niche, in their own words: ${profile.target_niche}`);
  if (profile.audience) lines.push(`Audience: ${profile.audience}`);
  if (profile.positioning) lines.push(`Positioning: ${profile.positioning}`);
  if (profile.priorities) lines.push(`Business priorities: ${profile.priorities}`);
  if (profile.notes) lines.push(`Additional business context: ${profile.notes}`);
  return lines.join("\n");
}

function withExclusions(prompt: string, excludedDomains: string[]): string {
  return excludedDomains.length
    ? `${prompt}\n\nDo not propose any of these, they are already known: ${excludedDomains.join(", ")}`
    : prompt;
}

/** Who the operator's own business competes with — driven by their brand profile. */
export function profilePrompt(profile: BrandProfile) {
  return (excludedDomains: string[]) =>
    withExclusions(
      `Find direct competitors for this ecommerce brand — other online stores selling comparable products to comparable customers.

${profileBrief(profile)}

Look for brands that genuinely overlap on what they sell and who they sell to, not
merely the biggest names in the category. A giant marketplace is not a useful
competitor for a small brand.

This product can only monitor stores built on Shopify, so strongly prefer independent
direct-to-consumer brands that run their own Shopify storefront.

Name up to eight, each with its website domain and one sentence on what overlaps, and
rate how closely its customers overlap this brand's as one of: none, partial, good, strong.`,
      excludedDomains,
    );
}

/**
 * Who else to try, when a site the operator typed into "Add competitor" could not
 * be added. Keyed on that attempt, not on the operator's own brand — "kfc.com
 * won't work, try mcdonalds.com" is a same-category substitution, a different
 * question from "who competes with my own store".
 */
export function alternativesPrompt(failedName: string, failedUrl: string) {
  return (excludedDomains: string[]) =>
    withExclusions(
      `"${failedName}" (${bareDomain(failedUrl)}) cannot be added as a monitored competitor here — it is either unreachable or does not run its storefront on Shopify, which is the only platform this product can currently monitor.

Find direct competitors — brands in the exact same specific product category, selling to
genuinely comparable customers, who run their own Shopify store. Favor close, same-category
substitutes (for a fried-chicken chain, other fried-chicken or burger chains — not a pizza
chain) over merely the biggest names in the broader industry.

Name up to eight, each with its website domain and one sentence on what overlaps, and
rate how closely its customers overlap as one of: none, partial, good, strong.`,
      excludedDomains,
    );
}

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

type Evaluated =
  | { kind: "rejected"; domain: string; reason: string }
  | { kind: "kept"; row: SuggestionRow };

/** Prove one candidate is a store the pipeline can read, then score it against the operator's brand. */
async function evaluateCandidate(candidate: Candidate, profile: BrandProfile | null): Promise<Evaluated> {
  const domain = bareDomain(candidate.domain);

  // Shopify only: for this caller a store that is anything else is rejected either
  // way, so probing for what else it might be is just waiting.
  const read = await readStore(domain, { shopifyOnly: true });
  if (!read || !isPipelineMonitorable(read)) {
    return { kind: "rejected", domain, reason: "Not a Shopify store with a public product feed." };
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
    return { kind: "rejected", domain, reason: compat.reasons[0] ?? "Cannot be monitored." };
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

/** The candidates in the model's JSON, or an error saying what was wrong. */
export function parseCandidates(text: string): Candidate[] {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("The search result was not valid JSON.");
  }
  const list = (value as { candidates?: unknown } | null)?.candidates;
  if (!Array.isArray(list)) throw new Error("The search result had no list of competitors.");

  const out: Candidate[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const { domain, name, rationale, fit } = item as Record<string, unknown>;
    if (typeof domain !== "string" || !bareDomain(domain)) continue;
    out.push({
      domain,
      name: typeof name === "string" ? name : domain,
      rationale: typeof rationale === "string" ? rationale : "",
      fit: typeof fit === "string" ? fit : undefined,
    });
  }
  return out;
}

export interface DiscoveryInput {
  supabase: Supabase;
  /** Null for alternatives to one specific site: those are left unscored and unfiltered. */
  profile: BrandProfile | null;
  promptFor: (excludedDomains: string[]) => string;
  /** Domains already known, monitored or dismissed, so none is proposed twice. */
  excluded: Set<string>;
  maxRounds: number;
  progress: Progress;
  signal?: AbortSignal;
  emit: (frame: DiscoveryFrame) => void;
}

export interface DiscoveryOutcome {
  suggestions: CompetitorSuggestion[];
  rejected: { domain: string; reason: string }[];
  belowThreshold: number;
  strongMatches: number | null;
}

export async function runDiscovery(input: DiscoveryInput): Promise<DiscoveryOutcome> {
  const { supabase, profile, promptFor, maxRounds, progress, signal, emit } = input;

  const seen = new Set(input.excluded);
  const rejected: { domain: string; reason: string }[] = [];
  let belowThreshold = 0;
  let outcome: DiscoveryOutcome = { suggestions: [], rejected, belowThreshold: 0, strongMatches: profile ? 0 : null };

  const stage = (
    stageName: DiscoveryStage,
    label: string,
    round: number,
    position: Parameters<Progress["at"]>[0],
  ) => emit({ type: "progress", percent: progress.at(position), stage: stageName, label, round, rounds: maxRounds });

  const activity = (text: string, tone: "info" | "ok" | "skip" = "info") => emit({ type: "activity", text, tone });

  /** The best open suggestions, as the operator will see them on any later visit. */
  const openSuggestions = async (): Promise<CompetitorSuggestion[]> => {
    const { data, error } = await supabase
      .from("competitor_suggestions")
      .select("*")
      .eq("status", "suggested")
      .order("match_score", { ascending: false, nullsFirst: false })
      .limit(MAX_SUGGESTIONS);
    if (error) throw new Error(error.message);
    return (data ?? []) as CompetitorSuggestion[];
  };

  const strongIn = (rows: CompetitorSuggestion[]) => rows.filter((row) => (row.match_score ?? 0) >= STRONG_MATCH_PCT).length;

  for (let round = 1; round <= maxRounds; round++) {
    if (signal?.aborted) break;

    stage("searching", round === 1 ? "Searching the web for competitors" : `Searching again (round ${round} of up to ${maxRounds})`, round, {
      stage: "search",
      round,
      fraction: 0,
    });

    // ---- Search, and answer in structure, in one call ------------------------
    let candidates: Candidate[];
    try {
      let text = "";
      let searches = 0;
      let lastTitle: string | null = null;
      let truncated = false;

      for await (const event of meteredStream(supabase, "competitor_search", [{ role: "user", content: promptFor([...seen]) }], {
        tier: "standard",
        search: true,
        schema: CANDIDATE_SCHEMA,
        maxOutputTokens: 16000,
        timeoutMs: 150_000,
        signal,
      })) {
        if (event.type === "search") {
          searches += 1;
          activity(searches === 1 ? "Searching the web" : `Searching the web (search ${searches})`);
          stage("searching", "Searching the web for competitors", round, {
            stage: "search",
            round,
            fraction: Math.min(0.92, searches / EXPECTED_SEARCHES),
          });
        } else if (event.type === "thinking") {
          const title = thoughtTitle(event.text);
          if (title && title !== lastTitle) {
            lastTitle = title;
            activity(title);
          }
        } else if (event.type === "text") {
          text += event.text;
        } else if (event.type === "done") {
          truncated = event.truncated;
        }
      }

      if (truncated) throw new ShownError("The search ran out of room before it finished. Try again.");
      candidates = parseCandidates(text);
    } catch (error) {
      if (signal?.aborted) break;
      // A later round failing must not discard what earlier rounds found.
      if (round === 1) throw error;
      activity("A later search did not finish, so this is what was found so far.", "skip");
      break;
    }

    stage("searching", "Reading the results", round, { stage: "search", round, fraction: 1 });

    const fresh = candidates.filter((candidate) => {
      const domain = bareDomain(candidate.domain);
      return domain && !seen.has(domain);
    });
    for (const candidate of fresh) seen.add(bareDomain(candidate.domain));

    if (!fresh.length) {
      activity("Nothing new turned up, so it stopped looking.", "skip");
      break;
    }

    activity(`Found ${fresh.length} possible ${fresh.length === 1 ? "competitor" : "competitors"}`);

    // ---- Check every candidate, reporting each as it finishes ----------------
    stage("checking", `Checking ${fresh.length} ${fresh.length === 1 ? "store" : "stores"}`, round, {
      stage: "check",
      round,
      fraction: 0,
    });

    const kept: SuggestionRow[] = [];
    let checked = 0;

    await Promise.all(
      fresh.map(async (candidate) => {
        const result = await evaluateCandidate(candidate, profile);

        if (result.kind === "rejected") {
          rejected.push({ domain: result.domain, reason: result.reason });
          activity(`${result.domain}: ${result.reason}`, "skip");
        } else {
          kept.push(result.row);
          const { match_score: score, status } = result.row;
          if (status === "filtered") {
            belowThreshold += 1;
            activity(`${result.row.domain}: a Shopify store, but only a ${score}% match, so it is set aside`, "skip");
          } else {
            activity(
              `${result.row.domain}: a Shopify store${score !== null ? `, ${score}% match` : ""}${
                result.row.compat?.status === "warning" ? " (may be bot-protected)" : ""
              }`,
              "ok",
            );
          }
        }

        checked += 1;
        stage("checking", `Checking ${fresh.length} ${fresh.length === 1 ? "store" : "stores"}`, round, {
          stage: "check",
          round,
          fraction: checked / fresh.length,
        });
      }),
    );

    // ---- Save now, so a stop at any point keeps what was found ----------------
    stage("saving", "Ranking the matches", round, { stage: "save", round, fraction: 0.5 });

    let saved: CompetitorSuggestion[] = [];
    if (kept.length) {
      const { data, error } = await supabase
        .from("competitor_suggestions")
        // Ignore duplicates rather than update them. Every kept domain is one not seen
        // before (they are excluded up front), so there is nothing to rewrite, and a
        // merge would need UPDATE on `domain`, which is deliberately not granted: it is
        // the dedupe key (supabase/05).
        .upsert(kept, { onConflict: "brand_id,domain", ignoreDuplicates: true })
        .select();
      if (error) throw new Error(error.message);
      saved = (data ?? []) as CompetitorSuggestion[];
    }

    // For the operator's own competitors, show the best of everything still open,
    // not only what this search found, so the screen matches what a reload shows.
    // Alternatives to one specific site stay on their own results.
    const open = profile
      ? await openSuggestions()
      : saved.filter((row) => row.status === "suggested").slice(0, MAX_SUGGESTIONS);

    outcome = { suggestions: open, rejected, belowThreshold, strongMatches: profile ? strongIn(open) : null };
    emit({ type: "results", ...outcome, final: false });

    // Enough means enough *strong* matches, not enough names: three 45% stores are a
    // worse answer than two 90% ones. Unscored runs can only count.
    const enough = profile ? strongIn(open) >= MIN_STRONG_MATCHES : open.length >= MAX_SUGGESTIONS;
    if (enough || open.length >= MAX_SUGGESTIONS) break;

    if (round < maxRounds && profile) {
      const strong = strongIn(open);
      activity(
        `${strong === 0 ? "No" : `Only ${strong}`} strong ${strong === 1 ? "match" : "matches"} (${STRONG_MATCH_PCT}%+) so far, so it is looking for more.`,
      );
    }
  }

  return outcome;
}
