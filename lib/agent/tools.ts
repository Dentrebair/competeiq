import type { PageFocus, ToolName, ToolRequest } from "@/lib/agent/draft";
import { AGENT_LIMITS } from "@/lib/agent/limits";
import { OBJECTIVE_QUESTION, type Finding, type Objective } from "@/lib/agent/prompt";
import { geminiStream, modelFor } from "@/lib/gemini";
import { CHANNEL_LABEL, type SalesChannel } from "@/lib/merchant-profile";
import { modelCostUsd } from "@/lib/model-cost";
import { get, listShopifyProducts, visibleText } from "@/lib/store-reader";
import type { ModelUsage } from "@/lib/types/database";

/**
 * The three things the agent may look up. All read-only.
 *
 * The model says which one and roughly what for. Addresses, the owner's identity and
 * the wording of a web search are filled in here, so nothing a competitor writes on a
 * page can send a request somewhere else or put the owner's details in a search.
 */

export interface AgentCache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlMs: number): Promise<void>;
}

export type ToolContext = {
  /** The owner's own Shopify store, when they have one and have listed main products. */
  ownStore: string | null;
  currency: string | null;
  competitor: { name: string; origin: string | null; productUrl: string | null };
  channel: SalesChannel;
  objective: Objective | null;
  cache: AgentCache;
  now: Date;
  signal: AbortSignal;
};

export type ToolResult = Finding & {
  /** Product names read from the owner's store, which a draft may then use. */
  products: string[];
  usage: ModelUsage | null;
  costUsd: number;
};

const DAY_MS = 86_400_000;
const MAX_OWN_PRODUCTS = 8;

export function availableTools(context: ToolContext): ToolName[] {
  const tools: ToolName[] = [];
  if (context.ownStore) tools.push("own_products");
  if (context.competitor.origin) tools.push("competitor_page");
  if (context.objective) tools.push("channel_research");
  return tools;
}

/** What the screen says while a lookup runs. */
export function toolStep(tool: ToolName, context: ToolContext): string {
  if (tool === "own_products") return "Looking through your products";
  if (tool === "competitor_page") return `Reading ${context.competitor.name}'s website`;
  return `Checking what works on ${CHANNEL_LABEL[context.channel]} now`;
}

const FREE = { products: [], usage: null, costUsd: 0 };

/** Run one lookup. Never throws: a lookup that fails leaves the draft to be written without it. */
export async function runTool(request: ToolRequest, context: ToolContext): Promise<ToolResult> {
  const label = {
    own_products: "From the owner's own store",
    competitor_page: `From ${context.competitor.name}'s website`,
    channel_research: `Current advice for ${CHANNEL_LABEL[context.channel]}`,
  }[request.tool];
  const failed = (text: string): ToolResult => ({ tool: request.tool, label, ok: false, text, ...FREE });

  try {
    const result =
      request.tool === "own_products"
        ? await ownProducts(request.keywords, context)
        : request.tool === "competitor_page"
          ? await competitorPage(request.page, request.focus, context)
          : await channelResearch(context);
    if (!result) return failed("Nothing could be read. Write the draft without it, and do not guess what it says.");
    return { tool: request.tool, label, ok: true, ...FREE, ...result, text: result.text.slice(0, AGENT_LIMITS.maxToolChars) };
  } catch (error) {
    if (context.signal.aborted) throw error;
    console.error(JSON.stringify({ event: "agent_lookup_failed", tool: request.tool, error: error instanceof Error ? error.message : String(error) }));
    return failed("The lookup failed. Write the draft without it, and do not guess what it says.");
  }
}

type Reading = Pick<ToolResult, "text"> & Partial<Pick<ToolResult, "products" | "usage" | "costUsd">>;

/** Try again once when a request comes back with nothing: most of these are a slow or busy site. */
async function twice<T>(read: () => Promise<T | null>, signal: AbortSignal): Promise<T | null> {
  for (let attempt = 0; attempt <= AGENT_LIMITS.maxToolRetries && !signal.aborted; attempt++) {
    const value = await read();
    if (value !== null) return value;
  }
  return null;
}

async function ownProducts(keywords: string[], { ownStore, currency, signal }: ToolContext): Promise<Reading | null> {
  const listed = await twice(() => listShopifyProducts(ownStore!), signal);
  if (!listed) return null;

  const words = keywords.flatMap((k) => k.toLowerCase().split(/\s+/)).filter((w) => w.length > 2);
  const found = listed.products
    .map((product) => {
      const text = `${product.title} ${product.category ?? ""}`.toLowerCase();
      return { product, hits: words.filter((word) => text.includes(word)).length };
    })
    .filter(({ hits }) => hits > 0)
    .sort((a, b) => b.hits - a.hits)
    .slice(0, MAX_OWN_PRODUCTS)
    .map(({ product }) => product);

  if (found.length === 0) return { text: `No product in the owner's store matches ${keywords.join(", ") || "that"}.` };
  return {
    text: found
      .map((p) => `- ${p.title}${p.price === null ? "" : ` (${currency ? `${currency} ` : ""}${p.price.toFixed(2)})`}`)
      .join("\n"),
    products: found.map((p) => p.title),
  };
}

const FOCUS_WORDS: Record<PageFocus, RegExp | null> = {
  offer: /\b(?:save|off|sale|bundle|pack|subscribe|gift|free|code|deal|ends)\b/gi,
  shipping: /\b(?:shipping|delivery|returns?|orders? over)\b/gi,
  positioning: null,
};

/** The parts of a page around the words that matter, since a page opens with menus. */
export function focusText(text: string, focus: PageFocus, max: number = AGENT_LIMITS.maxToolChars): string {
  const words = FOCUS_WORDS[focus];
  if (!words || text.length <= max) return text.slice(0, max);
  const spans: [number, number][] = [];
  for (const { index } of text.matchAll(words)) {
    const last = spans.at(-1);
    if (last && index - 150 <= last[1]) last[1] = index + 150;
    else spans.push([Math.max(0, index - 150), index + 150]);
  }
  return (spans.length ? spans.map(([from, to]) => text.slice(from, to)).join(" … ") : text).slice(0, max);
}

const hostOf = (url: string | null): string | null => {
  try {
    return url ? new URL(url).hostname.replace(/^www\./, "") : null;
  } catch {
    return null;
  }
};

/** Whether an address is on the competitor's own site. */
export const onSite = (url: string | null, origin: string | null): boolean => {
  const host = hostOf(url);
  const site = hostOf(origin);
  return Boolean(host && site && (host === site || host.endsWith(`.${site}`)));
};

async function competitorPage(page: ToolRequest["page"], focus: PageFocus, context: ToolContext): Promise<Reading | null> {
  const { origin, productUrl } = context.competitor;
  const url = page === "product" && onSite(productUrl, origin) ? productUrl! : origin!;
  const key = `page:${focus}:${url}`;
  const saved = await context.cache.get(key);
  if (saved) return { text: saved };

  const text = await twice(async () => {
    const result = await get(url);
    // A page that sends us off their site is not their page.
    if (!result.ok || !onSite(result.finalUrl, origin)) return null;
    return focusText(visibleText(result.body), focus) || null;
  }, context.signal);
  if (!text) return null;
  await context.cache.set(key, text, DAY_MS);
  return { text };
}

const RESEARCH_SCHEMA = {
  type: "object",
  properties: {
    points: { type: "array", description: "Three to five points, each one plain sentence.", items: { type: "string" } },
  },
  required: ["points"],
  additionalProperties: false,
};

async function channelResearch({ channel, objective, cache, now, signal }: ToolContext): Promise<Reading | null> {
  const month = now.toISOString().slice(0, 7);
  const key = `research:${channel}:${objective}:${month}`;
  const saved = await cache.get(key);
  if (saved) return { text: saved };

  // General on purpose. Naming the owner, the competitor or a product would put them in a
  // web search, and would make the answer useless for the next alert.
  const prompt = `Search the web for current advice on ${CHANNEL_LABEL[channel]} for a small online store: ${OBJECTIVE_QUESTION[objective!]}. It is ${month}.

Give three to five points on what works now and any recent change to how the platform behaves. Only what your sources support. No statistics, prices or percentages. No brand names. No discounts or price cuts.`;

  let text = "";
  let searches = 0;
  let paid: Pick<ToolResult, "usage" | "costUsd"> | null = null;
  let points: string[] = [];
  try {
    for await (const event of geminiStream([{ role: "user", content: prompt }], {
      search: true,
      schema: RESEARCH_SCHEMA,
      thinking: "low",
      maxOutputTokens: AGENT_LIMITS.maxOutputTokens,
      timeoutMs: AGENT_LIMITS.toolTimeoutMs,
      signal,
    })) {
      if (event.type === "search") searches += 1;
      else if (event.type === "text") text += event.text;
      else if (event.type === "done") {
        paid = { usage: event.usage, costUsd: modelCostUsd(event.model, event.usage, searches) };
        if (!event.truncated) points = readPoints(text);
      }
    }
  } catch (error) {
    if (signal.aborted) throw error;
    console.error(JSON.stringify({ event: "agent_research_failed", error: error instanceof Error ? error.message : String(error) }));
  }

  // Searches already run are charged for, whether or not the answer arrived.
  paid ??= { usage: null, costUsd: modelCostUsd(modelFor("standard"), {}, searches) };
  if (points.length === 0) return { text: "The search found nothing useful.", ...paid };
  const answer = points.map((point) => `- ${point}`).join("\n");
  await cache.set(key, answer, 30 * DAY_MS);
  return { text: answer, ...paid };
}

function readPoints(text: string): string[] {
  try {
    const points = (JSON.parse(text) as { points?: unknown }).points;
    return Array.isArray(points) ? points.filter((p): p is string => typeof p === "string" && p.trim() !== "").slice(0, 5) : [];
  } catch {
    return [];
  }
}
