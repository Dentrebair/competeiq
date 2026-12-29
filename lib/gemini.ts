import type { ModelUsage } from "@/lib/types/database";

/**
 * The product's edge to Gemini: every model call in the app and the worker goes
 * through here — competitor discovery, alert analysis, chat, the per-change
 * interpretation and the morning briefing.
 *
 * Written against Google's Interactions API (`POST /v1beta/interactions`). Plain
 * `fetch`, no SDK: a handful of small calls do not justify a dependency. The key
 * travels in the `x-goog-api-key` header and never in the URL, which would write
 * it into every access log.
 *
 * No `server-only` marker, deliberately: the worker runs this in plain Node, where
 * that marker throws. The key is a non-public env var, so a client bundle would see
 * `undefined` rather than a secret.
 *
 * Things learned from the live API rather than the docs, which matter here:
 *   - `max_output_tokens` includes thinking tokens. A reasoning call with a small
 *     budget can spend all of it thinking and return an empty or cut-off answer, so
 *     budgets for reasoning calls are generous.
 *   - A truncated answer comes back as `status: "incomplete"`, not as an error.
 *   - `thinking_level` accepts low | medium | high; "minimal" is rejected.
 *   - Multi-turn input is a list of `user_input` / `model_output` steps.
 */

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";

/**
 * Two tiers, overridable because model ids change faster than this file should.
 *   standard  - discovery, and reading a change into a summary: volume work.
 *   reasoning - analysis, chat and the briefing: the hard thinking, run rarely.
 */
export type ModelTier = "standard" | "reasoning";

/** gemini-4-argon was the reasoning model until Google retired it on 15 December 2026 and named this one. */
const DEFAULT_MODELS: Record<ModelTier, string> = {
  standard: "gemini-3.8-flash",
  reasoning: "gemini-4-carbon",
};

const MODEL_ENV: Record<ModelTier, string> = {
  standard: "GEMINI_MODEL",
  reasoning: "GEMINI_REASONING_MODEL",
};

export function modelFor(tier: ModelTier): string {
  return process.env[MODEL_ENV[tier]]?.trim() || DEFAULT_MODELS[tier];
}

export type ThinkingLevel = "low" | "medium" | "high";

export interface CallOptions {
  tier?: ModelTier;
  /** Instructions that frame the whole exchange, as opposed to the input itself. */
  system?: string;
  thinking?: ThinkingLevel;
  /** Includes thinking tokens; see the note above. */
  maxOutputTokens?: number;
  timeoutMs?: number;
  /** Stops the request when nobody is waiting for the answer any more. */
  signal?: AbortSignal;
}

const JSON_TIMEOUT_MS = 90_000;
const STREAM_TIMEOUT_MS = 300_000;

export class GeminiError extends Error {
  /** Set when the call was paid for but its answer could not be used. */
  usage?: ModelUsage;
}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

function requestBody(
  input: unknown,
  options: CallOptions,
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  const generation: Record<string, unknown> = {};
  if (options.maxOutputTokens !== undefined) generation.max_output_tokens = options.maxOutputTokens;
  if (options.thinking !== undefined) generation.thinking_level = options.thinking;

  return {
    model: modelFor(options.tier ?? "standard"),
    input,
    ...(options.system ? { system_instruction: options.system } : {}),
    ...(Object.keys(generation).length ? { generation_config: generation } : {}),
    ...extra,
  };
}

function apiKey(): string {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError("GEMINI_API_KEY is not set.");
  return key;
}

function failure(status: number, body: unknown): GeminiError {
  const detail = (body as { error?: { message?: string } } | null)?.error?.message;
  return new GeminiError(`Gemini request failed (HTTP ${status})${detail ? `: ${detail}` : "."}`);
}

function networkFailure(error: unknown, timeoutMs: number): GeminiError {
  if (error instanceof Error && error.name === "AbortError") {
    return new GeminiError(`Gemini did not answer within ${Math.round(timeoutMs / 1000)} seconds.`);
  }
  return new GeminiError(`Could not reach Gemini: ${error instanceof Error ? error.message : "network error"}`);
}

async function interact(body: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<unknown> {
  const key = apiKey();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  if (signal?.aborted) controller.abort();
  signal?.addEventListener("abort", () => controller.abort(), { once: true });

  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    throw networkFailure(error, timeoutMs);
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Handled below: an unparseable body is an error either way.
  }

  if (!response.ok) throw failure(response.status, parsed);
  if (parsed === null) throw new GeminiError("Gemini returned a response that was not JSON.");
  return parsed;
}

/** The answer text: the `text` blocks of the `model_output` steps, in order. */
export function textOf(response: unknown): string {
  const steps = (response as { steps?: unknown })?.steps;
  if (!Array.isArray(steps)) {
    const keys = response && typeof response === "object" ? Object.keys(response).join(", ") : typeof response;
    throw new GeminiError(`Gemini's response had no steps (top-level fields: ${keys || "none"}).`);
  }

  const parts: string[] = [];
  for (const step of steps as { type?: string; content?: { type?: string; text?: string }[] }[]) {
    if (step.type !== "model_output" || !Array.isArray(step.content)) continue;
    for (const block of step.content) {
      if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
    }
  }

  const text = parts.join("").trim();
  if (!text) throw new GeminiError("Gemini returned no text.");
  return text;
}

/** Token counts in the product's own shape. Gemini's separate thinking tokens are kept, not folded in. */
export function usageOf(response: unknown): ModelUsage {
  const usage = ((response as { usage?: Record<string, unknown> })?.usage ?? {}) as Record<string, unknown>;
  const n = (value: unknown) => (typeof value === "number" ? value : 0);
  return {
    input_tokens: n(usage.total_input_tokens),
    output_tokens: n(usage.total_output_tokens),
    thought_tokens: n(usage.total_thought_tokens),
    cached_tokens: n(usage.total_cached_tokens),
  };
}

/**
 * The heading of a reasoning summary, e.g. "Evaluating the Options".
 *
 * Gemini streams its reasoning as short markdown paragraphs that open with a bold
 * title. The title is what a person watching wants to read; the paragraph under it
 * is too long and too much the model talking to itself. Null for a continuation
 * chunk with no title, so it is not shown as a step of its own.
 */
export function thoughtTitle(summary: string): string | null {
  const match = /^\s*\*\*(.+?)\*\*/.exec(summary);
  const title = match?.[1].trim();
  return title ? title : null;
}

export interface JsonResult<T> {
  data: T;
  usage: ModelUsage;
  /** The model that actually answered, for the record stored beside the result. */
  model: string;
}

/**
 * Ask for JSON matching `schema`, and get back what it cost.
 *
 * An answer that was cut off (`incomplete`) is an error, not a partial result:
 * truncated JSON either fails to parse or, worse, parses into something shorter
 * than what was asked for.
 */
export async function geminiJsonWithUsage<T>(
  prompt: string,
  schema: object,
  options: CallOptions = {},
): Promise<JsonResult<T>> {
  const body = requestBody(prompt, options, {
    response_format: { type: "text", mime_type: "application/json", schema },
  });
  const response = await interact(body, options.timeoutMs ?? JSON_TIMEOUT_MS, options.signal);
  const paidFor = (error: GeminiError) => Object.assign(error, { usage: usageOf(response) });

  if ((response as { status?: string }).status === "incomplete") {
    throw paidFor(new GeminiError("Gemini's answer was cut off before it finished. Try again."));
  }

  let data: T;
  try {
    data = JSON.parse(textOf(response)) as T;
  } catch (error) {
    throw paidFor(error instanceof GeminiError ? error : new GeminiError("Gemini returned text that was not valid JSON."));
  }

  return { data, usage: usageOf(response), model: body.model as string };
}

/** As {@link geminiJsonWithUsage}, for callers that only want the data. */
export async function geminiJson<T>(prompt: string, schema: object, options: CallOptions = {}): Promise<T> {
  return (await geminiJsonWithUsage<T>(prompt, schema, options)).data;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export type StreamEvent =
  | { type: "text"; text: string }
  /** The model ran a web search. The query is not exposed while streaming; the fact of it is the progress. */
  | { type: "search" }
  /** A summary of the model's reasoning so far, so a long think is not a silent pause. */
  | { type: "thinking"; text: string }
  | { type: "done"; usage: ModelUsage; truncated: boolean; model: string };

function stepsFor(turns: ChatTurn[]) {
  return turns.map((turn) => ({
    type: turn.role === "user" ? "user_input" : "model_output",
    content: [{ type: "text", text: turn.content }],
  }));
}

export interface StreamOptions extends CallOptions {
  /**
   * Make the streamed text JSON matching this schema. Reasoning summaries still
   * stream first, so a long structured answer can show its progress.
   */
  schema?: object;
  /**
   * Let the model search the web (Google Search grounding). Works together with
   * `schema`, which is what lets one call both research and answer in structure,
   * with no second call to extract the answer from prose.
   */
  search?: boolean;
}

/**
 * Stream a reply to a conversation, as it is written.
 *
 * Yields text and thought-summary events, then one `done` with usage and whether
 * the reply was cut short. Pass `signal` to stop when the reader goes away.
 */
export async function* geminiStream(
  turns: ChatTurn[],
  options: StreamOptions = {},
): AsyncGenerator<StreamEvent> {
  const key = apiKey();
  const timeoutMs = options.timeoutMs ?? STREAM_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  options.signal?.addEventListener("abort", () => controller.abort(), { once: true });

  const body = requestBody(stepsFor(turns), options, {
    stream: true,
    ...(options.search ? { tools: [{ type: "google_search" }] } : {}),
    ...(options.schema
      ? { response_format: { type: "text", mime_type: "application/json", schema: options.schema } }
      : {}),
    generation_config: {
      ...(options.maxOutputTokens !== undefined ? { max_output_tokens: options.maxOutputTokens } : {}),
      ...(options.thinking !== undefined ? { thinking_level: options.thinking } : {}),
      thinking_summaries: "auto",
    },
  });

  try {
    let response: Response;
    try {
      response = await fetch(ENDPOINT, {
        method: "POST",
        signal: controller.signal,
        headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw networkFailure(error, timeoutMs);
    }

    if (!response.ok) {
      let parsed: unknown = null;
      try {
        parsed = await response.json();
      } catch {
        // No usable body; the status alone is reported.
      }
      throw failure(response.status, parsed);
    }
    if (!response.body) throw new GeminiError("Gemini returned no stream.");

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let finished = false;

    while (true) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (error) {
        throw networkFailure(error, timeoutMs);
      }
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });

      let newline: number;
      while ((newline = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, newline).trimEnd();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith("data:")) continue;

        let event: Record<string, unknown>;
        try {
          event = JSON.parse(line.slice(5).trim());
        } catch {
          continue;
        }

        if (event.event_type === "error") {
          const message = (event.error as { message?: string } | undefined)?.message;
          throw new GeminiError(`Gemini stopped the reply${message ? `: ${message}` : "."}`);
        }

        if (event.event_type === "step.start") {
          const step = event.step as { type?: string } | undefined;
          if (step?.type === "google_search_call") yield { type: "search" };
        }

        if (event.event_type === "step.delta") {
          const delta = event.delta as { type?: string; text?: string; content?: { text?: string } } | undefined;
          if (delta?.type === "text" && typeof delta.text === "string") {
            yield { type: "text", text: delta.text };
          } else if (delta?.type === "thought_summary" && typeof delta.content?.text === "string") {
            yield { type: "thinking", text: delta.content.text };
          }
        }

        if (event.event_type === "interaction.completed") {
          const interaction = event.interaction as { status?: string } | undefined;
          finished = true;
          yield {
            type: "done",
            usage: usageOf(interaction),
            truncated: interaction?.status === "incomplete",
            model: body.model as string,
          };
        }
      }
    }

    if (!finished) throw new GeminiError("Gemini's reply ended unexpectedly.");
  } finally {
    clearTimeout(timer);
  }
}
