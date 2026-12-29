import { factLines } from "@/lib/alert-events";
import { signalTypeLabel } from "@/lib/signals";
import type { Alert, AlertAlternative } from "@/lib/types/database";

/**
 * "Go deeper" — the second pass over one alert.
 *
 * Every alert already carries one recommended action, written as the signal
 * arrived. This produces the alternatives: other approaches the operator could
 * take, each with what it costs them.
 *
 * On demand, deliberately. Generating two approaches for all thirty-nine alerts
 * a day would produce dozens of instructions nobody reads, at a hundred times
 * the cost — the product's job is to narrow attention, not to manufacture more of
 * it. So this runs when the operator opens an alert and asks, and only then.
 *
 * The request itself runs in app/api/analysis/route.ts, which streams its
 * progress. This module is the part that is pure: what is asked, what shape the
 * answer must take, and how to read it.
 *
 * No `server-only` marker: the progress UI shares the frame types below.
 */

/**
 * The shape the model must return.
 *
 * `strict`-style: every property required, `additionalProperties: false`. A model
 * that omits `tradeoff` produces an alternative the operator cannot choose
 * between — the tradeoff is the entire reason the alternative is worth showing,
 * so it is required rather than optional.
 */
export const ANALYSIS_SCHEMA = {
  type: "object",
  properties: {
    deeper_impact: {
      type: "string",
      description:
        "Three or four short points, one per line, no bullet characters or numbering, each a single sentence of under 25 words, on what this change does to THIS brand specifically — which of their products, which price positions, which customers. Lead with the effect, not the background. Name their categories and figures where the profile gives them. If the brand profile is thin or inferred, give the assumption as its own short point rather than a preamble.",
    },
    alternatives: {
      type: "array",
      minItems: 2,
      maxItems: 2,
      description:
        "Exactly two genuinely different postures, not two phrasings of one move. If one of them is 'do nothing', include it — holding is often correct and the operator deserves to see it argued rather than omitted.",
      items: {
        type: "object",
        properties: {
          approach: {
            type: "string",
            description:
              "Two to four words naming the posture. 'Match on price', 'Hold and differentiate', 'Wait for their promo to end'.",
          },
          action: {
            type: "string",
            description:
              "What to actually do, specific enough to start today. Name the lever and the target.",
          },
          tradeoff: {
            type: "string",
            description:
              "What this costs them — margin, positioning, time, optionality. One sentence, concrete. Never 'may not work' or 'carries some risk'.",
          },
        },
        required: ["approach", "action", "tradeoff"],
        additionalProperties: false,
      },
    },
  },
  required: ["deeper_impact", "alternatives"],
  additionalProperties: false,
} as const;

export const ANALYSIS_SYSTEM_PROMPT = `You advise a single ecommerce/D2C brand on competitor moves.

The reader is the brand owner. They have already seen a one-line summary of this
change and one recommended action. You are the second opinion they asked for when
that was not enough — so do not restate the summary back to them, and do not
repeat the action they have already read.

Write in plain sentences. Never use em dashes or semicolons.

Give them exactly two alternatives. Each one is a different posture toward the same
situation, and each one costs them something. Naming that cost is the whole job:
an alternative without a stated tradeoff is not a choice, it is a suggestion.

Rules:

- Use the brand's own catalogue, categories and price band when reasoning. If the
  brand profile is marked inferred, say what you are assuming rather than stating
  it as fact.
- Never write "monitor the situation", "consider reviewing", or "evaluate your
  options". If the honest answer is to do nothing, say that plainly and say for
  how long and what would change your mind.
- Give numbers where the data gives you numbers. Never "significant" or
  "substantial" where a figure exists.
- Do not invent customer segments, margins, or sales data. Nothing in this system
  knows the brand's margins unless the operator wrote them in their profile.`;

/** How many alternatives an analysis offers. */
export const MAX_ALTERNATIVES = 2;

/** The alert, rendered for the prompt. Only fields the model should reason from. */
export function alertContext(alert: Alert): string {
  const lines: string[] = ["<competitor_signal>"];

  lines.push(`Competitor: ${alert.competitor_name}`);
  lines.push(`Type: ${signalTypeLabel(alert.signal_type)}`);
  lines.push(`Severity as rated: ${alert.severity}`);
  lines.push(`Detected: ${alert.created_at}`);
  lines.push("");
  lines.push(`What changed: ${alert.summary}`);

  if (alert.impact) lines.push(`Impact already noted: ${alert.impact}`);
  if (alert.recommended_action) {
    lines.push(`Action already given to the operator: ${alert.recommended_action}`);
  }

  if (alert.product_title) lines.push(`Product: ${alert.product_title}`);
  if (alert.matched_product) lines.push(`Competes with the operator's own product: ${alert.matched_product}`);
  lines.push(...factLines(alert));
  if (typeof alert.previous_price === "number" && typeof alert.current_price === "number") {
    const unit = alert.currency ? `${alert.currency} ` : "";
    lines.push(
      `Price: ${unit}${alert.previous_price} → ${unit}${alert.current_price}` +
        (typeof alert.delta_pct === "number" ? ` (${alert.delta_pct.toFixed(1)}%)` : ""),
    );
  }

  // Said plainly rather than omitted: an unclassified alert has no severity
  // judgement behind it, and the model should not inherit confidence from a
  // rating that was never made.
  if (!alert.ai_available) {
    lines.push("");
    lines.push(
      "NOTE: automated interpretation failed for this signal. The severity above is a placeholder, not a judgement. Reason from the raw change only.",
    );
  }

  lines.push("</competitor_signal>");
  return lines.join("\n");
}


/** What the model returns, once parsed and checked. */
export interface AnalysisContent {
  deeper_impact: string;
  alternatives: AlertAlternative[];
}

/**
 * The model's JSON, or null when it is not the shape asked for.
 *
 * The response schema makes a wrong shape close to impossible, but an analysis
 * with nothing in it, saved silently, is worse than an error the operator can
 * retry from — so this is checked rather than trusted.
 */
export function parseAnalysis(text: string): AnalysisContent | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object") return null;
  const { deeper_impact, alternatives } = value as Record<string, unknown>;

  if (typeof deeper_impact !== "string" || !deeper_impact.trim()) return null;
  if (!Array.isArray(alternatives) || alternatives.length === 0) return null;

  const checked: AlertAlternative[] = [];
  for (const item of alternatives) {
    if (!item || typeof item !== "object") return null;
    const { approach, action, tradeoff } = item as Record<string, unknown>;
    if (typeof approach !== "string" || typeof action !== "string" || typeof tradeoff !== "string") return null;
    checked.push({ approach, action, tradeoff });
  }
  // Two is the product's answer: a choice between two is a decision, five is a menu.
  return { deeper_impact, alternatives: checked.slice(0, MAX_ALTERNATIVES) };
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
