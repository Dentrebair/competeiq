import "server-only";

import { getBrand } from "@/lib/dal";
import {
  GeminiError,
  geminiJsonWithUsage,
  geminiStream,
  modelFor,
  type CallOptions,
  type ChatTurn,
  type StreamEvent,
  type StreamOptions,
} from "@/lib/gemini";
import { modelUse, type ModelUse } from "@/lib/model-cost";
import type { createClient } from "@/lib/supabase/server";

/**
 * What each brand's AI use costs, and the daily limit on it (supabase/36).
 *
 * Every call an owner sets off goes through here, except the channel agent's, which keeps
 * its own fuller record in agent_runs. The limit adds the two together.
 */

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type AiPurpose = "chat" | "analysis" | "competitor_search" | "store_reading";

/** Why this brand may not use more AI today, or null. Refuses when it cannot be checked. */
export async function aiSpendingStop(supabase: Supabase): Promise<{ error: string; status: number } | null> {
  const [brand, { data: spent, error }] = await Promise.all([getBrand(), supabase.rpc("ai_spent_today")]);
  if (error || spent === null || !brand) {
    console.error(JSON.stringify({ event: "ai_spend_unreadable", error: error?.message ?? "no brand" }));
    return { error: "Could not check today's AI spending, so nothing was started. Try again in a moment.", status: 500 };
  }
  if (Number(spent) < brand.maxAiUsdPerDay) return null;
  return {
    error: `Today's AI limit for your account (about $${brand.maxAiUsdPerDay}) is used up. It resets at midnight UTC. Your alerts and checks are not affected.`,
    status: 429,
  };
}

/** Never throws: an answer already given matters more than its record. */
async function record(supabase: Supabase, purpose: AiPurpose, use: ModelUse): Promise<void> {
  const { error } = await supabase.from("usage_log").insert({ kind: "ai", purpose, ...use });
  if (error) console.error(JSON.stringify({ event: "ai_use_not_recorded", purpose, error: error.message }));
}

/** Thinking is billed but not shown, so an unfinished answer has to assume some. */
const ASSUMED_THINKING_TOKENS = 2000;
const CHARS_PER_TOKEN = 4;

/**
 * An answer that was stopped part way never says what it cost, but it was not free.
 * Without a guess, closing the page just before the end would be a way around the limit.
 */
function estimate(model: string, sentChars: number, receivedChars: number, searches: number): ModelUse {
  return modelUse(
    model,
    {
      input_tokens: Math.ceil(sentChars / CHARS_PER_TOKEN),
      output_tokens: Math.ceil(receivedChars / CHARS_PER_TOKEN),
      thought_tokens: ASSUMED_THINKING_TOKENS,
    },
    searches,
  );
}

/** {@link geminiStream}, with what it cost saved however it ends. */
export async function* meteredStream(
  supabase: Supabase,
  purpose: AiPurpose,
  turns: ChatTurn[],
  options: StreamOptions,
): AsyncGenerator<StreamEvent> {
  let use: ModelUse | null = null;
  let answering = false;
  let received = 0;
  let searches = 0;
  try {
    for await (const event of geminiStream(turns, options)) {
      answering = true;
      if (event.type === "search") searches += 1;
      if (event.type === "text" || event.type === "thinking") received += event.text.length;
      if (event.type === "done") use = modelUse(event.model, event.usage, searches);
      yield event;
    }
  } finally {
    // A request that was refused outright cost nothing. One that was stopped did.
    if (!use && (answering || options.signal?.aborted)) {
      const sent = (options.system?.length ?? 0) + turns.reduce((sum, turn) => sum + turn.content.length, 0);
      use = estimate(modelFor(options.tier ?? "standard"), sent, received, searches);
    }
    if (use) await record(supabase, purpose, use);
  }
}

/** {@link geminiJsonWithUsage}, with what it cost saved, an unusable answer included. */
export async function meteredJson<T>(
  supabase: Supabase,
  purpose: AiPurpose,
  prompt: string,
  schema: object,
  options: CallOptions = {},
): Promise<T> {
  try {
    const { data, usage, model } = await geminiJsonWithUsage<T>(prompt, schema, options);
    await record(supabase, purpose, modelUse(model, usage));
    return data;
  } catch (error) {
    if (error instanceof GeminiError && error.usage) {
      await record(supabase, purpose, modelUse(modelFor(options.tier ?? "standard"), error.usage));
    }
    throw error;
  }
}
