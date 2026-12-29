import "server-only";

import type { DraftFrame } from "@/lib/agent/draft";
import type { AgentResult, RunOptions } from "@/lib/agent/harness";
import { AGENT_LIMITS } from "@/lib/agent/limits";
import type { PastDraft } from "@/lib/agent/memory";
import type { AgentCache } from "@/lib/agent/tools";
import { aiSpendingStop } from "@/lib/ai-usage";
import type { createClient } from "@/lib/supabase/server";
import { userError } from "@/lib/user-messages";

/** What every route that runs the agent needs around it: the spending limit, saved lookups, and the stream. */

export type Supabase = Awaited<ReturnType<typeof createClient>>;

export const refuse = (error: string, status: number) => Response.json({ error }, { status });

/** What today's attempts have cost so far, or null when it cannot be read. */
async function spentToday(supabase: Supabase): Promise<number | null> {
  const today = `${new Date().toISOString().slice(0, 10)}T00:00:00Z`;
  const { data, error } = await supabase.from("agent_runs").select("cost_usd").gte("created_at", today);
  if (error) {
    console.error(JSON.stringify({ event: "agent_spend_unreadable", error: error.message }));
    return null;
  }
  return data.reduce((sum, row) => sum + Number(row.cost_usd), 0);
}

/** Why nothing more may be spent today, or null: on drafts and plans, or by this brand at all. Refuses when it cannot be checked. */
export async function spendingStop(supabase: Supabase): Promise<{ error: string; status: number } | null> {
  const [spent, stop] = await Promise.all([spentToday(supabase), aiSpendingStop(supabase)]);
  if (stop) return stop;
  if (spent === null) return { error: "Could not check today's AI spending, so nothing was written. Try again in a moment.", status: 500 };
  if (spent < AGENT_LIMITS.dailyCapUsd) return null;
  return { error: `Today's limit for AI drafts and plans (about $${AGENT_LIMITS.dailyCapUsd}) is used up. It resets at midnight UTC.`, status: 429 };
}

/** Saved lookups. A cache that cannot be read or written costs a repeat, never the draft. */
export function cacheIn(supabase: Supabase): AgentCache {
  return {
    async get(key) {
      const { data } = await supabase
        .from("agent_cache")
        .select("value")
        .eq("key", key)
        .gt("expires_at", new Date().toISOString())
        .maybeSingle();
      return data?.value ?? null;
    },
    async set(key, value, ttlMs) {
      const now = Date.now();
      await supabase.from("agent_cache").delete().lt("expires_at", new Date(now).toISOString());
      const { error } = await supabase
        .from("agent_cache")
        .upsert({ key, value, expires_at: new Date(now + ttlMs).toISOString() }, { onConflict: "brand_id,key" });
      if (error) console.error(JSON.stringify({ event: "agent_cache_write_failed", error: error.message }));
    },
  };
}

/** How many answered drafts to look through for the few worth showing the model. */
const PAST_DRAFTS = 50;

export async function answeredDrafts(supabase: Supabase): Promise<PastDraft[]> {
  const { data } = await supabase
    .from("channel_drafts")
    .select("event, channel, draft, feedback, feedback_at")
    .not("feedback", "is", null)
    .order("feedback_at", { ascending: false })
    .limit(PAST_DRAFTS);
  return (data ?? []) as PastDraft[];
}

/**
 * Run one attempt and stream what it is doing. `save` records the attempt whatever became
 * of it, and returns what to show when there is something to show. Closing the page stops
 * the work, and what it had cost by then is still recorded.
 */
export function streamAttempt<T>({
  name,
  context,
  run,
  save,
}: {
  /** For the logs, such as "channel_draft". */
  name: string;
  context: Record<string, unknown>;
  run: (options: RunOptions) => Promise<AgentResult<T>>;
  save: (result: AgentResult<T>) => Promise<unknown | null>;
}): Response {
  const reader = new AbortController();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (frame: DraftFrame) => {
        try {
          controller.enqueue(new TextEncoder().encode(`${JSON.stringify(frame)}\n`));
        } catch {
          // The reader has gone; there is nobody to tell.
        }
      };

      try {
        const result = await run({ signal: reader.signal, onStep: (label) => send({ type: "step", label }) });
        console.log(JSON.stringify({ event: `${name}_run`, ...context, outcome: result.outcome, ...result.trace }));
        const saved = await save(result);

        if (saved) send({ type: "done", draft: saved });
        else if (result.outcome === "fallback") send({ type: "fallback", note: result.note });
        else if (result.outcome === "error") {
          send({ type: "error", message: userError(`${name}_failed`, result.message, "The draft could not be written. Try again.", context) });
        }
      } catch (caught) {
        send({ type: "error", message: userError(`${name}_not_saved`, caught, "The result could not be saved, so it isn't shown. Try again.", context) });
      } finally {
        try {
          controller.close();
        } catch {
          // Already closed by the reader cancelling.
        }
      }
    },
    cancel() {
      reader.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      // Streaming through a proxy that buffers defeats the entire point.
      "X-Accel-Buffering": "no",
    },
  });
}
