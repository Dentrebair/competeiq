import "server-only";

/**
 * The app's edge to Gemini, used for competitor discovery: the web search that
 * finds candidates, and the two structured reads that turn a website or a
 * description into a brand profile. Chat, alert analysis and the briefing stay
 * on Claude (lib/anthropic.ts).
 *
 * Written against Google's Interactions API (`POST /v1beta/interactions`), which
 * is what its current docs describe. Plain `fetch`, no SDK: three small calls do
 * not justify a dependency. The key travels in the `x-goog-api-key` header and
 * never in the URL, which would write it into every access log.
 *
 * Search and structured output are two separate requests on purpose. Combining a
 * search tool with a response schema in one call is not documented for every
 * model, and the two-step shape works on all of them.
 */

const ENDPOINT = "https://generativelanguage.googleapis.com/v1beta/interactions";

/** Overridable because model ids change faster than this file should. */
const DEFAULT_MODEL = "gemini-3.8-flash";

const SEARCH_TIMEOUT_MS = 150_000;
const JSON_TIMEOUT_MS = 60_000;

export class GeminiError extends Error {}

export function isGeminiConfigured(): boolean {
  return Boolean(process.env.GEMINI_API_KEY);
}

function model(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
}

async function interact(body: Record<string, unknown>, timeoutMs: number): Promise<unknown> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new GeminiError("GEMINI_API_KEY is not set.");

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    response = await fetch(ENDPOINT, {
      method: "POST",
      signal: controller.signal,
      headers: { "x-goog-api-key": key, "Content-Type": "application/json" },
      body: JSON.stringify({ model: model(), ...body }),
    });
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new GeminiError(`Gemini did not answer within ${Math.round(timeoutMs / 1000)} seconds.`);
    }
    throw new GeminiError(`Could not reach Gemini: ${error instanceof Error ? error.message : "network error"}`);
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

  if (!response.ok) {
    const detail = (parsed as { error?: { message?: string } } | null)?.error?.message;
    throw new GeminiError(`Gemini request failed (HTTP ${response.status})${detail ? `: ${detail}` : "."}`);
  }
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

/** Ask a question that needs the live web. Returns prose. */
export async function geminiSearch(prompt: string): Promise<string> {
  const response = await interact({ input: prompt, tools: [{ type: "google_search" }] }, SEARCH_TIMEOUT_MS);
  return textOf(response);
}

/**
 * Ask for JSON matching `schema`. `system` is folded into the prompt rather than
 * sent as a separate field, so this does not depend on a field the docs do not
 * show.
 */
export async function geminiJson<T>(prompt: string, schema: object, system?: string): Promise<T> {
  const response = await interact(
    {
      input: system ? `${system}\n\n---\n\n${prompt}` : prompt,
      response_format: { type: "text", mime_type: "application/json", schema },
    },
    JSON_TIMEOUT_MS,
  );

  try {
    return JSON.parse(textOf(response)) as T;
  } catch (error) {
    if (error instanceof GeminiError) throw error;
    throw new GeminiError("Gemini returned text that was not valid JSON.");
  }
}
