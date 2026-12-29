import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  alertRow,
  baselineRows,
  interpretationRequest,
  parseInterpretation,
  productHandle,
  type ApifyProduct,
  type BaselineEntry,
} from "@/lib/pipeline/signal-evaluation";

import { evaluateGrowth } from "@/lib/pipeline/growth-rules";

import { runWf02Reference } from "../reference/wf02-reference";

/**
 * Parity with WF-02's own code, for what is still meant to match it: the plain price
 * rule, the request sent to the model without a business profile, how a reply is read,
 * the Alert row and the price Baseline.
 *
 * Promotions, stock and the catalogue follow ADR-0008 instead, and are covered by
 * growth-rules.test.ts. The products here are therefore at full price and unchanged.
 *
 * Products are a real Death Wish Coffee dataset (Apify run 7K7t0Nh2X0lqm7i9D,
 * 2026-08-23). Each scenario varies only the Baseline, and asserts what fired, so it can
 * never pass by producing nothing on both sides.
 */

type Product = ApifyProduct & { url: string; title: string; priceMin: number };

const PRODUCTS = (
  JSON.parse(readFileSync(new URL("../fixtures/apify/deathwish-2026-08-23.json", import.meta.url), "utf8")) as Product[]
).map((product) => ({ ...product, compareAtPrice: null }));

const COMPETITOR = {
  id: "9d6c4723-e9d9-4e1b-98e7-f313237f25be",
  name: "Death Wish Coffee",
  domain: "deathwishcoffee.com",
};
const RUN_ID = "7K7t0Nh2X0lqm7i9D";
const DATASET_ID = "ofSwJinQWclbR8c4K";
const NOW = new Date("2026-09-14T08:00:00.000Z");

const REPLIES = [
  '{"severity":"high","summary":"Clean reply. Second sentence.","impact":"Lands on your core range. It pressures entry price points.","recommended_action":"Reprice the 10oz ground SKU today."}',
  '```json\n{"severity":"low","summary":"Fenced reply. Second sentence.","impact":"Fenced impact.","recommended_action":"Fenced action."}\n```',
  'Here is my reading:\n{"summary":"Wrapped in prose. Second sentence.","impact":"Wrapped impact.","recommended_action":"Wrapped action."}\nHope this helps.',
  "Not JSON at all.",
  '{"summary":"Only a summary came back."}',
  "",
];
const replyCycle = (index: number) => REPLIES[index % REPLIES.length];
const allFail = () => null;

const without = (row: object, keys: string[]) => Object.fromEntries(Object.entries(row).filter(([key]) => !keys.includes(key)));

const exactBaseline = (products: Product[] = PRODUCTS): BaselineEntry[] =>
  products.map((product) => ({ product_handle: productHandle(product), last_price: product.priceMin }));

const priced = PRODUCTS.filter((product) => product.priceMin > 0);
const handleOf = (product: Product) => productHandle(product) as string;

function withPrices(overrides: Map<string, number | string | null>): BaselineEntry[] {
  return exactBaseline().map((row) =>
    overrides.has(row.product_handle as string)
      ? { ...row, last_price: overrides.get(row.product_handle as string) ?? null }
      : row,
  );
}

interface Scenario {
  name: string;
  products: Product[];
  baseline: BaselineEntry[];
  reply: (index: number) => string | null;
  fired: (changes: ReturnType<typeof evaluateGrowth>) => void;
}

const SCENARIOS: Scenario[] = [
  {
    name: "price moves around the thresholds",
    products: PRODUCTS,
    baseline: withPrices(
      new Map<string, number | string | null>([
        [handleOf(priced[0]), priced[0].priceMin * 1.25], // -20%: high
        [handleOf(priced[1]), priced[1].priceMin / 1.2], // +20%: high
        [handleOf(priced[2]), priced[2].priceMin / 1.1], // +10%: medium
        [handleOf(priced[3]), priced[3].priceMin * 1.049], // under 5%: ignored
        [handleOf(priced[4]), String(priced[4].priceMin * 1.3)], // PostgREST string numeric
        [handleOf(priced[5]), null], // no stored price: ignored
        [handleOf(priced[6]), priced[6].priceMin / 1.05], // the 5% boundary
      ]),
    ),
    reply: replyCycle,
    fired: (changes) => {
      const prices = changes.filter((change) => change.signal_type === "sku_price_change");
      expect(prices.length).toBeGreaterThanOrEqual(4);
      expect(prices.map((change) => change.product_handle)).not.toContain(handleOf(priced[3]));
    },
  },
  {
    name: "more price moves than the cap: biggest ten kept",
    products: PRODUCTS,
    baseline: withPrices(
      new Map(priced.slice(0, 14).map((product, index) => [handleOf(product), product.priceMin * (1 + (index + 2) * 0.03)])),
    ),
    reply: replyCycle,
    fired: (changes) => {
      expect(changes.filter((change) => change.signal_type === "sku_price_change")).toHaveLength(10);
    },
  },
  {
    name: "no change at all",
    products: PRODUCTS,
    baseline: exactBaseline(),
    reply: replyCycle,
    fired: (changes) => expect(changes).toEqual([]),
  },
  {
    name: "Claude unavailable for every change",
    products: PRODUCTS,
    baseline: withPrices(new Map([[handleOf(priced[0]), priced[0].priceMin * 1.25]])),
    reply: allFail,
    fired: (changes) => expect(changes.map((change) => change.signal_type)).toEqual(["sku_price_change"]),
  },
];

describe("Signal Evaluation matches WF-02", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(SCENARIOS)("$name", async (scenario) => {
    const reference = await runWf02Reference({
      products: scenario.products as unknown as Record<string, unknown>[],
      baseline: scenario.baseline as unknown as Record<string, unknown>[],
      competitor: COMPETITOR,
      runId: RUN_ID,
      datasetId: DATASET_ID,
      reply: scenario.reply,
    });

    const changes = evaluateGrowth({
      products: scenario.products,
      baseline: scenario.baseline,
      competitor: COMPETITOR,
      scope: null,
      catalog: null,
    });
    scenario.fired(changes);

    // What WF-02 had no notion of is compared elsewhere.
    expect(changes.map((change) => without(change, ["event", "severity", "facts"]))).toEqual(reference.changes);
    // The prompt text is what is pinned. The reference also records the Claude model
    // and token limit n8n used; those are not part of the product any more.
    expect(changes.map((change) => interpretationRequest(change))).toEqual(
      reference.prompts.map(({ system, messages }) => ({ system, messages })),
    );
    expect(
      changes.map((change, index) => {
        const reply = scenario.reply(index);
        const row = alertRow(change, reply === null ? null : parseInterpretation(reply), RUN_ID);
        return without(row, ["event", "facts", "matched_product", "move_channel"]);
      }),
    ).toEqual(reference.alerts);

    // last_in_stock has no WF-02 equivalent — added after the port, and not
    // part of the parity surface (supabase/12). Stripped
    // before the parity comparison, then checked directly against the
    // fixture's own available/fullyOutOfStock fields.
    const baseline = baselineRows(scenario.products, COMPETITOR.id, NOW);
    expect(
      baseline.map((row) => ({
        competitor_id: row.competitor_id,
        product_handle: row.product_handle,
        product_title: row.product_title,
        product_url: row.product_url,
        currency: row.currency,
        last_price: row.last_price,
        last_seen_at: row.last_seen_at,
      })),
    ).toEqual(reference.baselineRows);

    const expectedStock = new Map<string, boolean | null>();
    for (const product of scenario.products) {
      const handle = productHandle(product);
      if (!handle || expectedStock.has(handle)) continue;
      expectedStock.set(
        handle,
        typeof product.fullyOutOfStock === "boolean"
          ? !product.fullyOutOfStock
          : typeof product.available === "boolean"
            ? product.available
            : null,
      );
    }
    expect(baseline.map((row) => [row.product_handle, row.last_in_stock])).toEqual([
      ...expectedStock.entries(),
    ]);
  });
});
