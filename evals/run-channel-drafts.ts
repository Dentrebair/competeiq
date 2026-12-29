import { mkdirSync, writeFileSync } from "node:fs";

import { runAgent, runChannelAgent, type AgentResult } from "@/lib/agent/harness";
import type { AgentCache } from "@/lib/agent/tools";
import { launchPlanTask } from "@/lib/blueprint/tasks";
import { CASES } from "./channel-draft-cases";
import { PLAN_CASES, PLAN_CHANNELS } from "./launch-plan-cases";

/**
 * Runs the example moves, or the example launch plans, through the real agent and the live model. COSTS MONEY: about
 * one to five cents a case. Saves nothing to the database.
 *
 *   npm run eval:drafts            3 cases
 *   npm run eval:drafts -- 33      all of them
 *   npm run eval:drafts -- plans   the 6 launch plans instead
 *
 * Prints how many passed, how long they took and what they cost, and writes the results
 * to evals/results/ to be read. Whether advice is any good is a person's call.
 */

const BUDGET_USD = 1;
const AT_ONCE = 3;

const saved = new Map<string, string>();
const cache: AgentCache = { get: async (key) => saved.get(key) ?? null, set: async (key, value) => void saved.set(key, value) };

type Example = { name: string; run: () => Promise<AgentResult<unknown>> };
const options = () => ({ signal: new AbortController().signal });
const drafts = CASES.map(({ name, input }): Example => ({ name, run: () => runChannelAgent({ ...input, tools: { ...input.tools, cache } }, options()) }));
const plans = PLAN_CASES.map(({ name, subject }): Example => ({ name, run: () => runAgent(launchPlanTask(subject, PLAN_CHANNELS), options()) }));

const examples = process.argv[2] === "plans" ? plans : drafts;
const wanted = Math.min(examples.length, Math.max(1, Number(process.argv[2]) || (examples === plans ? plans.length : 3)));
// Spread over the whole list, so a small run still meets different moves and channels.
const cases = Array.from({ length: wanted }, (_, i) => examples[Math.floor((i * examples.length) / wanted)]);

const done: { name: string; result: AgentResult<unknown> }[] = [];
const spent = () => done.reduce((sum, { result }) => sum + result.trace.cost_usd, 0);

const queue = [...cases];
async function worker() {
  for (let next = queue.shift(); next && spent() < BUDGET_USD; next = queue.shift()) {
    const result = await next.run();
    done.push({ name: next.name, result });
    const { trace } = result;
    console.log(
      `${result.outcome.padEnd(9)} ${next.name.padEnd(62)} ${(trace.latency_ms / 1000).toFixed(1)}s  $${trace.cost_usd.toFixed(4)}  ` +
        `lookups ${trace.tools_called.length}  fixes ${trace.repair_attempts}${result.outcome === "error" ? `  ${result.message}` : ""}`,
    );
    trace.guardrail_fails.forEach((fail) => console.log(`            rejected: ${fail}`));
  }
}

async function main() {
  console.log(`Running ${cases.length} of ${examples.length} cases, stopping at $${BUDGET_USD}.\n`);
  await Promise.all(Array.from({ length: AT_ONCE }, worker));

  const count = (outcome: AgentResult["outcome"]) => done.filter(({ result }) => result.outcome === outcome).length;
  const times = done.map(({ result }) => result.trace.latency_ms).sort((a, b) => a - b);
  const at = (share: number) => ((times[Math.min(times.length - 1, Math.floor(times.length * share))] ?? 0) / 1000).toFixed(1);
  console.log(
    `\n${count("draft")} passed, ${count("fallback")} withheld, ${count("error")} failed. ` +
      `Half took under ${at(0.5)}s, 95% under ${at(0.95)}s. Total $${spent().toFixed(3)} at the 2027 price.`,
  );

  mkdirSync("evals/results", { recursive: true });
  const file = `evals/results/${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
  writeFileSync(file, JSON.stringify(done, null, 2));
  console.log(`Results saved to ${file}`);
}

void main();
