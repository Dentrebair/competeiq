import { factLines, type AlertEvent } from "@/lib/alert-events";
import { whatChanged } from "@/lib/alert-facts";
import { adClaimIn, priceCutIn } from "@/lib/agent/guardrails";
import type { PricingPosture } from "@/lib/merchant-profile";
import { toPoints } from "@/lib/points";
import { signalTypeLabel } from "@/lib/signals";
import type { Alert, AlertAlternative } from "@/lib/types/database";

/**
 * What an owner can ask AI about one change, one thing at a time.
 *
 * An alert arrives with what was measured and nothing else. "meaning" says what it does to
 * their business and "options" gives two ways to answer it. Each is written only when it is
 * asked for, saved, and opened again for free (ADR-0015).
 *
 * The request runs in app/api/analysis/route.ts, which streams its progress. This module is
 * the part that is pure: what is asked, what shape the answer must take, and how it is
 * checked. No `server-only` marker: the screens share the types below.
 */
export const ANALYSIS_PARTS = ["meaning", "options"] as const;
export type AnalysisPart = (typeof ANALYSIS_PARTS)[number];
export const isAnalysisPart = (value: unknown): value is AnalysisPart => (ANALYSIS_PARTS as readonly unknown[]).includes(value);

/** A choice between two is a decision, and five is a menu. */
export const MAX_ALTERNATIVES = 2;
const MAX_POINTS = 3;

const text = (description: string) => ({ type: "string", description });
const object = (properties: Record<string, object>) => ({ type: "object", properties, required: Object.keys(properties), additionalProperties: false });

/** `required` everywhere: an option without its trade-off is not a choice. */
export const ANALYSIS_SCHEMA: Record<AnalysisPart, object> = {
  meaning: object({
    points: {
      type: "array",
      minItems: 2,
      maxItems: MAX_POINTS,
      description: "What this does to THIS brand: which of their products, price positions or customers. The biggest effect first.",
      items: text("One plain sentence of 14 words at most. An effect, never advice."),
    },
  }),
  options: object({
    alternatives: {
      type: "array",
      minItems: MAX_ALTERNATIVES,
      maxItems: MAX_ALTERNATIVES,
      description: "Exactly two different postures, not two phrasings of one move. The one you would choose comes first. Holding steady is a fair option when it is the honest one.",
      items: object({
        approach: text("Two to four words naming the posture, such as 'Hold and differentiate'."),
        action: text("What to do, in one sentence of 25 words at most, that they can finish in about 15 minutes with what they already have."),
        tradeoff: text("What it costs them in margin, positioning or time. One concrete sentence of 18 words at most. Never 'may not work'."),
      }),
    },
  }),
};

const RULES = `You advise the owner of one ecommerce brand on something a competitor did.

They can already see what changed, with the figures beside it. Do not tell them again.

Write in plain sentences. Never use em dashes or semicolons.

Rules:

- Use the brand's own catalogue, categories and price band when reasoning. If the
  profile is thin or marked inferred, say what you are assuming.
- Never write "monitor the situation", "consider reviewing", or "evaluate your options".
- Give the number where the data gives you one. Never "significant" or "substantial".
- Do not invent customer segments, margins or sales. Nothing here knows them unless the
  owner wrote them in their profile.
- Say nothing about the competitor's advertising beyond what the signal states.`;

export const ANALYSIS_SYSTEM_PROMPT: Record<AnalysisPart, string> = {
  meaning: `${RULES}
- Say what this change means for them and stop there. They ask for ideas separately, so
  give no advice.`,
  options: `${RULES}
- Give exactly two alternatives. Each costs them something, and naming that cost is the
  whole job.
- If the honest answer is to do nothing, say for how long and what would change your mind.`,
};

export const ANALYSIS_ASK: Record<AnalysisPart, string> = {
  meaning: "Say what this means for the brand.",
  options: "Give the two alternatives.",
};

/** How a kind of change is usually best looked at. */
const EVENT_ANGLE: Partial<Record<AlertEvent, string>> = {
  sold_out: "Their customers cannot buy it there now. Look at this as a chance to win that demand at full price.",
  partly_sold_out: "Many of their customers cannot get the size they want now. Look at this as a chance to win that demand at full price.",
  promotion: "Look at this as defence. Expect a short dip for a day or two, warn against rushed changes to running ads, and protect margin.",
  price_rise: "Look at this as room to hold or improve margin.",
  price_cut: "Think about what a lower price does to comparison shoppers, and answer with value before price.",
  price_cut_held: "The lower price has lasted two weeks, so treat it as their new position rather than a test.",
  launch: "Treat this as positioning news. Do not suggest developing a new product. Position what the business already sells against it.",
  removal: "Treat this as a permanent stockout: customers who bought it now need an alternative.",
};

/** The alert, rendered for the prompt. Only what was measured, and anything the owner has already been told. */
export function alertContext(alert: Alert): string {
  const priced = typeof alert.previous_price === "number" && typeof alert.current_price === "number";
  const unit = alert.currency ? `${alert.currency} ` : "";
  const angle = EVENT_ANGLE[alert.event as AlertEvent];
  return [
    "<competitor_signal>",
    `Competitor: ${alert.competitor_name}`,
    `Type: ${signalTypeLabel(alert.signal_type)}`,
    `Severity as rated: ${alert.severity}`,
    `Detected: ${alert.created_at}`,
    "",
    `What changed: ${whatChanged(alert) ?? alert.summary}`,
    alert.product_title ? `Product: ${alert.product_title}` : null,
    priced
      ? `Price: ${unit}${alert.previous_price} → ${unit}${alert.current_price}${typeof alert.delta_pct === "number" ? ` (${alert.delta_pct.toFixed(1)}%)` : ""}`
      : null,
    ...factLines(alert),
    alert.matched_product ? `Competes with the owner's own product: ${alert.matched_product}` : null,
    // Older alerts arrived with a suggestion. The owner has read it, so the options must be others.
    alert.recommended_action ? `Already suggested to the owner: ${alert.recommended_action}` : null,
    // Said plainly rather than omitted, so the model does not take confidence from a rating never made.
    alert.ai_available ? null : "NOTE: this alert was never rated. The severity above is a placeholder, not a judgement. Reason from the raw change only.",
    "</competitor_signal>",
    angle ? `\nHow to look at this kind of change: ${angle}` : null,
  ]
    .filter((line) => line !== null)
    .join("\n");
}

/** The columns of `alert_analyses` one part fills. The other part's are left as they were. */
export type AnalysisContent = { deeper_impact: string } | { alternatives: AlertAlternative[] };

const filled = (value: unknown): value is string => typeof value === "string" && value.trim() !== "";

/**
 * The model's JSON, or null when it is not the shape asked for. The schema makes a wrong shape
 * close to impossible, but an empty answer saved silently is worse than an error to retry from.
 */
export function parseAnalysis(part: AnalysisPart, reply: string): AnalysisContent | null {
  let value: unknown;
  try {
    value = JSON.parse(reply);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const { points, alternatives } = value as Record<string, unknown>;

  if (part === "meaning") {
    if (!Array.isArray(points) || points.length === 0 || !points.every(filled)) return null;
    // One point a line, which is how they are read back (lib/points.ts).
    return { deeper_impact: points.slice(0, MAX_POINTS).map((point) => point.replace(/\s+/g, " ").trim()).join("\n") };
  }

  if (!Array.isArray(alternatives) || alternatives.length === 0) return null;
  const checked: AlertAlternative[] = [];
  for (const item of alternatives) {
    const { approach, action, tradeoff } = (item ?? {}) as Record<string, unknown>;
    if (!filled(approach) || !filled(action) || !filled(tradeoff)) return null;
    checked.push({ approach, action, tradeoff });
  }
  return { alternatives: checked.slice(0, MAX_ALTERNATIVES) };
}

/**
 * The answer without anything the owner has ruled out, and without claims about ads nobody
 * could check. Null when nothing is left: no advice beats advice they have refused.
 */
export function allowedAnalysis(content: AnalysisContent, posture: PricingPosture | null, alert: Pick<Alert, "competitor_name" | "facts">): AnalysisContent | null {
  const fine = (words: string) => !priceCutIn(words, posture, alert.competitor_name) && !adClaimIn(words, alert.facts?.ads, alert.competitor_name);
  if ("alternatives" in content) {
    // The trade-off may well mention a price cut, as the thing being given up.
    const alternatives = content.alternatives.filter(
      ({ approach, action, tradeoff }) => fine(`${approach}\n${action}`) && !adClaimIn(tradeoff, alert.facts?.ads, alert.competitor_name),
    );
    return alternatives.length ? { alternatives } : null;
  }
  const points = toPoints(content.deeper_impact).filter(fine);
  return points.length ? { deeper_impact: points.join("\n") } : null;
}

/**
 * How the route calls the model. The budget includes thinking (see lib/gemini.ts).
 *
 * Low thinking, on purpose. At high, gemini-4-carbon thought for over three minutes on one
 * alert, used all 18,600 tokens it was allowed and wrote nothing (2026-12-28, about $0.38).
 * The budget caps what one click can cost, at about $0.16.
 */
export const ANALYSIS_CALL = {
  tier: "reasoning",
  thinking: "low",
  maxOutputTokens: 8000,
  timeoutMs: 120_000,
} as const;

/**
 * Lines of newline-delimited JSON the analysis route sends.
 *   phase   - a step the model's reasoning has reached, by title
 *   writing - the reasoning is done and the answer is being written
 *   done    - the analysis, already saved
 *   error   - it did not work; the message is for the operator
 */
export type AnalysisFrame =
  | { type: "phase"; title: string }
  | { type: "writing" }
  | { type: "done"; analysis: unknown }
  | { type: "error"; message: string };
