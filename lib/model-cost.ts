import type { ModelUsage } from "@/lib/types/database";

/**
 * What a model call costs, for spending limits and the run record. An estimate from
 * Google's published prices (ai.google.dev/gemini-api/docs/pricing, read 2026-12-28),
 * not a bill.
 *
 * Where a price is about to rise, the later one is used throughout, so a limit never lets
 * through more than it says. gemini-3.8-flash is half this until 31 December 2026.
 * gemini-4-carbon is $4 in, and 1.25 times that for a prompt being cached from 12 January 2027.
 */
type Price = { input: number; output: number };

const PER_MILLION: Record<string, Price> = {
  "gemini-3.8-flash": { input: 1.5, output: 7.5 },
  "gemini-4-carbon": { input: 5, output: 20 },
};

/** For a model not listed above. High on purpose: an unknown price must not slip past a limit. */
const UNKNOWN: Price = { input: 5, output: 30 };

/** Google charges per search the model runs, after a free monthly allowance this ignores. */
const PER_SEARCH = 0.014;

export function modelCostUsd(model: string, usage: ModelUsage, searches = 0): number {
  const price = PER_MILLION[model] ?? UNKNOWN;
  const output = (usage.output_tokens ?? 0) + (usage.thought_tokens ?? 0);
  return ((usage.input_tokens ?? 0) * price.input + output * price.output) / 1_000_000 + searches * PER_SEARCH;
}

/** One or more model calls, in the shape every spending record is saved in. */
export type ModelUse = { model: string; tokens_in: number; tokens_out: number; cost_usd: number };

export function modelUse(model: string, usage: ModelUsage, searches = 0): ModelUse {
  return {
    model,
    tokens_in: usage.input_tokens ?? 0,
    tokens_out: (usage.output_tokens ?? 0) + (usage.thought_tokens ?? 0),
    cost_usd: modelCostUsd(model, usage, searches),
  };
}

/** Add a call to a running total. Null is nothing spent yet. */
export function addUse(total: ModelUse | null, use: ModelUse): ModelUse {
  if (!total) return use;
  return {
    model: use.model,
    tokens_in: total.tokens_in + use.tokens_in,
    tokens_out: total.tokens_out + use.tokens_out,
    cost_usd: total.cost_usd + use.cost_usd,
  };
}
