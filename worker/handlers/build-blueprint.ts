import type { Job } from "pg-boss";

import { fromFeed, fromObservation, isGiftCard, type CatalogueProduct } from "@/lib/blueprint/catalogue";
import { GROUPING_SCHEMA, GROUPING_SYSTEM, groupItems, groupingPrompt, ownNames, readGrouping, type Grouping } from "@/lib/blueprint/categories";
import { buildReport, type OwnInput, type RivalInput } from "@/lib/blueprint/report";
import { readStorefront } from "@/lib/blueprint/storefront";
import { GeminiError, geminiJsonWithUsage, isGeminiConfigured, modelFor } from "@/lib/gemini";
import { isSelling } from "@/lib/merchant-profile";
import { modelCostUsd } from "@/lib/model-cost";
import type { BrandProfileInput } from "@/lib/pipeline/digest-request";
import type { JobData } from "@/lib/queue/jobs";
import { normaliseStoreUrl, readShopifyFeed } from "@/lib/store-reader";
import type { ModelUsage } from "@/lib/types/database";
import {
  getBlueprintRivals,
  getBrandProfile,
  getWaitingBlueprintBrand,
  recordGroupingRun,
  writeBlueprintFailure,
  writeBlueprintReady,
  type BlueprintRival,
} from "../db";
import { log, logError } from "../log";

/**
 * Builds the comparison half of a Launch Blueprint (ADR-0010).
 *
 * Reads what each competitor's last check already saved, so it never starts a scrape:
 * the owner decides how many products are read, and when. The stores' public pages are
 * read directly, which is free, and one small AI call sorts products into categories.
 */
const MAX_RIVALS = 5;
const GROUPING_TIMEOUT_MS = 60_000;
/** Includes the model's thinking. */
const GROUPING_MAX_TOKENS = 8_000;

export async function buildBlueprint(jobs: Job<JobData["build_blueprint"]>[]): Promise<void> {
  for (const { data } of jobs) {
    try {
      await build(data.blueprintId);
    } catch (error) {
      // Written down rather than retried: the owner is watching, and can press the button again.
      logError("build_blueprint_failed", error, { blueprintId: data.blueprintId });
      await writeBlueprintFailure(data.blueprintId, "The Blueprint could not be built. Try again in a moment.");
    }
  }
}

async function build(blueprintId: string): Promise<void> {
  const brandId = await getWaitingBlueprintBrand(blueprintId);
  if (!brandId) {
    log("blueprint_skipped", { blueprintId, reason: "not_waiting" });
    return;
  }

  const [profile, found] = await Promise.all([getBrandProfile(brandId), getBlueprintRivals(brandId, MAX_RIVALS)]);
  if (!profile?.stage) return writeBlueprintFailure(blueprintId, "Finish Store setup first, then build the Blueprint.");
  if (!found.some((rival) => rival.products.length > 0)) {
    return writeBlueprintFailure(blueprintId, "None of your competitors has a finished check yet. Run a check on one, then build the Blueprint.");
  }

  const [rivals, own] = await Promise.all([Promise.all(found.map(readRival)), readOwn(profile)]);
  const everything = [...rivals.flatMap((rival) => rival.read?.products ?? []), ...(own?.products ?? [])].filter((p) => !isGiftCard(p));
  const grouping = await group(blueprintId, everything, profile);

  const report = buildReport({
    stage: profile.stage,
    rivals,
    own,
    ownCurrency: profile.currency ?? null,
    heroes: profile.hero_products ?? [],
    grouping,
    now: new Date(),
  });
  await writeBlueprintReady(blueprintId, report);
  log("blueprint_ready", { blueprintId, rivals: rivals.length, products: everything.length, rows: report.rows.length, grouped_by_ai: grouping.byAi });
}

async function readRival(rival: BlueprintRival): Promise<RivalInput> {
  const products = rival.products.map(fromObservation);
  const origin = normaliseStoreUrl(rival.url)?.origin;
  const scope = rival.collected?.scope;
  return {
    id: rival.id,
    name: rival.name,
    read:
      products.length && rival.checked_at
        ? {
            products,
            currency: rival.currency,
            whole: scope?.mode === "whole_store" && !scope.may_have_more,
            checkedAt: new Date(rival.checked_at).toISOString(),
          }
        : null,
    unread: rival.compat === "blocked" ? "blocked" : rival.tried ? "failed" : "not_checked",
    storefront: origin && products.length ? await readStorefront(origin, rival.currency, titles(products)) : null,
  };
}

const titles = (products: CatalogueProduct[]) => new Map(products.map((p) => [p.handle, p.title]));

/** The owner's own store, read free from its public product list. Null before launch. */
async function readOwn(profile: BrandProfileInput): Promise<OwnInput> {
  const origin = profile.url && isSelling(profile.stage ?? null) ? normaliseStoreUrl(profile.url)?.origin : null;
  if (!origin) return null;
  const feed = await readShopifyFeed(origin);
  const products = (feed?.products ?? []).flatMap((product) => fromFeed(product) ?? []);
  const currency = profile.currency ?? null;
  return { products, mayHaveMore: feed?.mayHaveMore ?? false, currency, storefront: await readStorefront(origin, currency, titles(products)) };
}

/** Sort the products into shared categories. Without AI, or if it fails, the stores' own names do. */
async function group(blueprintId: string, products: CatalogueProduct[], profile: BrandProfileInput): Promise<Grouping> {
  if (!isGeminiConfigured() || products.length === 0) return ownNames;
  const started = Date.now();
  const found = groupItems(products);
  const sells = [profile.target_niche, ...(profile.categories ?? []), ...(profile.hero_products ?? []).map((p) => p.title)].filter(Boolean).join(", ");

  const record = async (outcome: "draft" | "error", model: string, usage: ModelUsage) => {
    try {
      await recordGroupingRun(blueprintId, {
        model,
        outcome,
        tokens_in: usage.input_tokens ?? 0,
        tokens_out: (usage.output_tokens ?? 0) + (usage.thought_tokens ?? 0),
        cost_usd: modelCostUsd(model, usage),
        latency_ms: Date.now() - started,
      });
    } catch (error) {
      // The comparison is still good. The missing cost is what needs noticing.
      logError("blueprint_cost_not_recorded", error, { blueprintId });
    }
  };

  try {
    const reply = await geminiJsonWithUsage<unknown>(groupingPrompt(found.items, sells), GROUPING_SCHEMA, {
      system: GROUPING_SYSTEM,
      thinking: "low",
      maxOutputTokens: GROUPING_MAX_TOKENS,
      timeoutMs: GROUPING_TIMEOUT_MS,
    });
    const grouping = readGrouping(reply.data, found);
    await record(grouping ? "draft" : "error", reply.model, reply.usage);
    return grouping ?? ownNames;
  } catch (error) {
    logError("blueprint_grouping_failed", error, { blueprintId });
    if (error instanceof GeminiError && error.usage) await record("error", modelFor("standard"), error.usage);
    return ownNames;
  }
}
