import type { AlertEvent } from "@/lib/alert-events";

/**
 * A channel draft: its shape, how the model is asked for it, and how the answer is read.
 *
 * Client-safe: the screen shows what this describes.
 */

export type DraftSource = "alert" | "blueprint" | "store_setup" | "own_store" | "competitor_page" | "channel_research";
export type DraftConfidence = "high" | "medium" | "low";

export type DraftContent = {
  /** What this move means on this channel. */
  diagnosis: string;
  recommended_move: string;
  execution_steps: string[];
  /** The ready-to-use text. */
  asset: { type: string; content: string };
  /** The owner's products the draft names, exactly as they are listed. */
  own_products: string[];
  sources: DraftSource[];
  confidence: DraftConfidence;
};

export type DraftFeedback = "implemented" | "no_time" | "not_relevant" | "drove_results";
export const DRAFT_FEEDBACK_LABEL: Record<DraftFeedback, string> = {
  implemented: "I used it",
  no_time: "No time yet",
  not_relevant: "Not relevant",
  drove_results: "It got results",
};

export const isDraftFeedback = (value: unknown): value is DraftFeedback =>
  typeof value === "string" && Object.hasOwn(DRAFT_FEEDBACK_LABEL, value);

export const DRAFT_SOURCE_LABEL: Record<DraftSource, string> = {
  alert: "This alert",
  blueprint: "Your Launch Blueprint",
  store_setup: "Your Store setup",
  own_store: "Your store's products",
  competitor_page: "Their website",
  channel_research: "Web research on this channel",
};

/** What the model can ask to look up before writing. */
export type ToolName = "own_products" | "competitor_page" | "channel_research";
export type PageFocus = "offer" | "shipping" | "positioning";
export type ToolRequest = { tool: ToolName; keywords: string[]; page: "product" | "home"; focus: PageFocus };

/** The PRD's lengths, in characters. The model is asked for these. */
const LENGTH = { diagnosis: 220, recommended_move: 260, step: 160, asset_type: 60, asset: 1200 } as const;
/** How far over is still fine. A sentence that runs slightly long is not worth paying to rewrite. */
const SLACK = 1.25;
const MAX_STEPS = 3;

/** The harness holds "high" back unless something was looked up: a model rates nearly everything high. */
export const CONFIDENCE = {
  type: "string",
  enum: ["high", "medium", "low"],
  description: "high only when something you looked up supports it. medium when it rests on what you were given. low when little of that bears on it.",
};

const string = (description: string) => ({ type: "string", description });

export function draftSchema(sources: DraftSource[], products: string[]): object {
  return {
    type: "object",
    properties: {
      diagnosis: string(`What this move means for them on this channel. Under ${LENGTH.diagnosis} characters.`),
      recommended_move: string(`The one thing to do on this channel. Under ${LENGTH.recommended_move} characters.`),
      execution_steps: {
        type: "array",
        description: `One to ${MAX_STEPS} steps, in order, each under ${LENGTH.step} characters.`,
        items: { type: "string" },
      },
      asset: {
        type: "object",
        properties: {
          type: string("What this is, for example 'Email and text'."),
          content: string(`The finished text, ready to paste, with line breaks. Under ${LENGTH.asset} characters.`),
        },
        required: ["type", "content"],
        additionalProperties: false,
      },
      ...(products.length
        ? { own_products: { type: "array", description: "Every one of their products you name, copied exactly.", items: { type: "string" } } }
        : {}),
      sources: { type: "array", description: "What the draft rests on.", items: { type: "string", enum: sources } },
      confidence: CONFIDENCE,
    },
    required: [
      "diagnosis",
      "recommended_move",
      "execution_steps",
      "asset",
      ...(products.length ? ["own_products"] : []),
      "sources",
      "confidence",
    ],
    additionalProperties: false,
  };
}

/**
 * The shape of one reply: a draft, or up to `lookupsLeft` things to look up first.
 * With nothing left to look up, only a draft can be given.
 */
export function replySchema(draft: object, tools: ToolName[], lookupsLeft: number): object {
  if (tools.length === 0 || lookupsLeft < 1) {
    return { type: "object", properties: { draft }, required: ["draft"], additionalProperties: false };
  }
  return {
    type: "object",
    properties: {
      lookups: {
        type: "array",
        description: `Up to ${lookupsLeft} things to look up before writing. Empty when you already have what you need, which is usual.`,
        items: {
          type: "object",
          properties: {
            tool: { type: "string", enum: tools },
            keywords: { type: "array", description: "own_products only: one to eight words to search for.", items: { type: "string" } },
            page: { type: "string", enum: ["product", "home"], description: "competitor_page only." },
            focus: { type: "string", enum: ["offer", "shipping", "positioning"], description: "competitor_page only." },
          },
          required: ["tool"],
          additionalProperties: false,
        },
      },
      draft,
    },
    required: ["lookups"],
    additionalProperties: false,
  };
}

export const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
export const clean = (value: unknown): string => (typeof value === "string" ? value.trim() : "");
export const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map(clean).filter(Boolean) : []);

/** The lookups asked for. Each tool counts once, and anything not on offer is ignored. */
export function readLookups(reply: unknown, tools: ToolName[], limit: number): ToolRequest[] {
  const asked = record(reply).lookups;
  const out: ToolRequest[] = [];
  for (const raw of Array.isArray(asked) ? asked : []) {
    const item = record(raw);
    const tool = tools.find((name) => name === item.tool);
    if (!tool || out.some((request) => request.tool === tool)) continue;
    out.push({
      tool,
      keywords: strings(item.keywords).slice(0, 8),
      page: item.page === "home" ? "home" : "product",
      focus: item.focus === "shipping" || item.focus === "positioning" ? item.focus : "offer",
    });
  }
  return out.slice(0, limit);
}

/** The draft part of a reply, before its shape is checked. */
export const draftIn = (reply: unknown): Record<string, unknown> => record(record(reply).draft);

/** The draft in a reply, or what is wrong with its shape, in words the model can act on. */
export function readDraft(reply: unknown, sources: DraftSource[]): { draft: DraftContent } | { problems: string[] } {
  const raw = draftIn(reply);
  const asset = record(raw.asset);
  const draft: DraftContent = {
    diagnosis: clean(raw.diagnosis),
    recommended_move: clean(raw.recommended_move),
    execution_steps: strings(raw.execution_steps),
    asset: { type: clean(asset.type), content: clean(asset.content) },
    own_products: strings(raw.own_products),
    sources: sources.filter((source) => strings(raw.sources).includes(source)),
    confidence: raw.confidence === "high" || raw.confidence === "medium" ? raw.confidence : "low",
  };

  const problems: string[] = [];
  const check = (name: string, value: string, max: number) => {
    if (!value) problems.push(`${name} is missing.`);
    else if (value.length > max * SLACK) problems.push(`${name} is ${value.length} characters. Keep it under ${max}.`);
  };
  check("diagnosis", draft.diagnosis, LENGTH.diagnosis);
  check("recommended_move", draft.recommended_move, LENGTH.recommended_move);
  check("asset type", draft.asset.type, LENGTH.asset_type);
  check("asset content", draft.asset.content, LENGTH.asset);
  if (draft.execution_steps.length < 1 || draft.execution_steps.length > MAX_STEPS) {
    problems.push(`Give one to ${MAX_STEPS} execution_steps.`);
  }
  draft.execution_steps.forEach((step, i) => check(`execution step ${i + 1}`, step, LENGTH.step));
  return problems.length ? { problems } : { draft };
}

/** What a stored draft was written for, so it can be weighed against a new one. */
export type DraftKind = { event: AlertEvent | null; channel: string };

/**
 * Lines of newline-delimited JSON the draft route sends.
 *   step     - what it is doing now
 *   done     - the draft, already saved
 *   fallback - nothing passed the checks; what is safe to say instead
 *   error    - it did not work; the message is for the operator
 */
export type DraftFrame =
  | { type: "step"; label: string }
  | { type: "done"; draft: unknown }
  | { type: "fallback"; note: FallbackNote }
  | { type: "error"; message: string };

/** Why there is no draft: it broke a rule twice, or ran out of time or budget. */
export type FallbackReason = "checks" | "limits";
export type FallbackNote = { reason: FallbackReason; what: string; checks: string[] };
