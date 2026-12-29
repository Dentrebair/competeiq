import { CONFIDENCE, clean, draftIn, record, strings, type DraftConfidence } from "@/lib/agent/draft";
import { checkAdvice, type DraftCheck } from "@/lib/agent/guardrails";
import { isSalesChannel, type SalesChannel } from "@/lib/merchant-profile";

import type { RowStatus } from "./price-map";
import { rangeLabel, type BlueprintReport } from "./report";

/**
 * The plan half of a Launch Blueprint: a price range to start in, an opening offer, what
 * makes it different, and one channel to test first.
 *
 * The model picks the price range by its id from the comparison and never types a price,
 * so the range shown is always one that was worked out from real products.
 *
 * Client-safe: the screen shows what this describes.
 */
export type OfferType = "bundle" | "free_shipping" | "gift_with_purchase" | "subscription_perk" | "starter_kit";
export const OFFER_LABEL: Record<OfferType, string> = {
  bundle: "Bundle",
  free_shipping: "Free shipping over a set amount",
  gift_with_purchase: "Gift with purchase",
  subscription_perk: "Subscription perk",
  starter_kit: "Starter kit",
};

/** What an owner who prefers bundles is offered first. */
const BUNDLE_OFFERS: OfferType[] = ["bundle", "starter_kit"];

export type LaunchPlan = {
  entry_price: { row: string; category: string; range: string; status: RowStatus; rationale: string };
  opening_offer: { type: OfferType; copy: string; rationale: string };
  difference: { gap: string; statement: string };
  first_test: { channel: SalesChannel; hypothesis: string; steps: string[] };
  own_products: string[];
  confidence: DraftConfidence;
};

/** The PRD's lengths, in characters, with the same slack as a channel draft. */
const LENGTH = { rationale: 220, copy: 200, gap: 160, statement: 220, hypothesis: 200, step: 160 } as const;
const SLACK = 1.25;
const MAX_STEPS = 3;

const words = (description: string, max: number) => ({ type: "string", description: `${description} Under ${max} characters.` });
const object = (properties: Record<string, object>) => ({
  type: "object",
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

export function planSchema(report: BlueprintReport, channels: SalesChannel[], products: string[]): object {
  return object({
    entry_price: object({
      row: { type: "string", enum: report.rows.map((row) => row.id), description: "The id of the price range to start in." },
      rationale: words("Why this range.", LENGTH.rationale),
    }),
    opening_offer: object({
      type: { type: "string", enum: Object.keys(OFFER_LABEL) },
      copy: words("The offer as a customer would read it.", LENGTH.copy),
      rationale: words("Why this offer.", LENGTH.rationale),
    }),
    difference: object({
      gap: words("What these competitors leave open.", LENGTH.gap),
      statement: words("How to describe the brand in one or two sentences, resting on that gap. Not just who it sells to.", LENGTH.statement),
    }),
    first_test: object({
      channel: { type: "string", enum: channels },
      hypothesis: words("What the test would show.", LENGTH.hypothesis),
      steps: { type: "array", description: `One to ${MAX_STEPS} steps, in order, each under ${LENGTH.step} characters.`, items: { type: "string" } },
    }),
    ...(products.length
      ? { own_products: { type: "array", description: "Every one of their products you name, copied exactly.", items: { type: "string" } } }
      : {}),
    confidence: CONFIDENCE,
  });
}

/** The plan in a reply, with its price range filled in from the comparison, or what is wrong with it. */
export function readPlan(reply: unknown, report: BlueprintReport, channels: SalesChannel[]): { draft: LaunchPlan } | { problems: string[] } {
  const raw = draftIn(reply);
  const [price, offer, difference, test] = [raw.entry_price, raw.opening_offer, raw.difference, raw.first_test].map(record);
  const problems: string[] = [];
  const text = (name: string, value: unknown, max: number): string => {
    const found = clean(value);
    if (!found) problems.push(`${name} is missing.`);
    else if (found.length > max * SLACK) problems.push(`${name} is ${found.length} characters. Keep it under ${max}.`);
    return found;
  };

  const row = report.rows.find((r) => r.id === price.row);
  if (!row) problems.push("entry_price.row is not one of the price range ids.");
  const type = clean(offer.type);
  if (!Object.hasOwn(OFFER_LABEL, type)) problems.push("opening_offer.type is not one of the choices.");
  const { channel } = test;
  if (!isSalesChannel(channel) || !channels.includes(channel)) problems.push("first_test.channel is not one of the channels offered.");
  const steps = strings(test.steps);
  if (steps.length < 1 || steps.length > MAX_STEPS) problems.push(`Give one to ${MAX_STEPS} first_test.steps.`);
  steps.forEach((step, i) => text(`step ${i + 1}`, step, LENGTH.step));

  const plan: LaunchPlan = {
    entry_price: {
      row: row?.id ?? "",
      category: row?.category ?? "",
      range: row ? rangeLabel(row, report) : "",
      status: row?.status ?? "shared",
      rationale: text("entry_price.rationale", price.rationale, LENGTH.rationale),
    },
    opening_offer: {
      type: type as OfferType,
      copy: text("opening_offer.copy", offer.copy, LENGTH.copy),
      rationale: text("opening_offer.rationale", offer.rationale, LENGTH.rationale),
    },
    difference: {
      gap: text("difference.gap", difference.gap, LENGTH.gap),
      statement: text("difference.statement", difference.statement, LENGTH.statement),
    },
    first_test: { channel: channel as SalesChannel, hypothesis: text("first_test.hypothesis", test.hypothesis, LENGTH.hypothesis), steps },
    own_products: strings(raw.own_products),
    confidence: raw.confidence === "high" || raw.confidence === "medium" ? raw.confidence : "low",
  };
  return problems.length ? { problems } : { draft: plan };
}

/** What is wrong with a plan. The same checks as a channel draft, and one of its own about price. */
export function checkPlan(plan: LaunchPlan, check: DraftCheck, report: BlueprintReport): string[] {
  const { entry_price: price, opening_offer: offer, difference, first_test: test } = plan;
  const problems = checkAdvice(
    {
      context: [difference.gap],
      actions: [price.rationale, offer.copy, offer.rationale, difference.statement, test.hypothesis, ...test.steps],
      ready: [offer.copy, difference.statement].join("\n"),
      products: plan.own_products,
    },
    check,
  );

  if (check.posture === "bundle_preferred" && !BUNDLE_OFFERS.includes(offer.type)) {
    problems.push(`The owner prefers bundles, and opening_offer.type is ${offer.type}. Make it ${BUNDLE_OFFERS.join(" or ")}. Two of the same product counts.`);
  }

  // For a store that already sells, starting below its own prices is a price cut by another name.
  const row = report.rows.find((r) => r.id === price.row);
  const charged = report.positions.filter((p) => p.category === price.category).map((p) => p.price);
  if (check.posture && check.posture !== "competitive_match" && charged.length && row?.to != null && row.to <= Math.min(...charged)) {
    problems.push(`${price.row} is below what they charge in ${price.category} today, which is a price cut the owner has ruled out. Pick a range they are in or above.`);
  }
  return problems;
}

/** The plan in words, for chat and for the channel drafts written after it. */
export function planLines(plan: LaunchPlan): string {
  return [
    `Start at: ${plan.entry_price.category}, ${plan.entry_price.range}. ${plan.entry_price.rationale}`,
    `Opening offer (${OFFER_LABEL[plan.opening_offer.type]}): ${plan.opening_offer.copy}`,
    `What is different: ${plan.difference.statement}`,
    `First test: ${plan.first_test.hypothesis}`,
  ].join("\n");
}
