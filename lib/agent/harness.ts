import { draftSchema, readDraft, readLookups, replySchema, type DraftConfidence, type DraftContent, type DraftSource, type FallbackNote, type FallbackReason, type ToolName } from "@/lib/agent/draft";
import { checkDraft, type DraftCheck } from "@/lib/agent/guardrails";
import { AGENT_LIMITS } from "@/lib/agent/limits";
import { fallbackNote, systemPrompt, turnPrompt, type Finding, type PromptInput, type TurnState } from "@/lib/agent/prompt";
import { availableTools, runTool, toolStep, type ToolContext } from "@/lib/agent/tools";
import { GeminiError, geminiJsonWithUsage, modelFor } from "@/lib/gemini";
import { modelCostUsd } from "@/lib/model-cost";
import type { AgentRun, ModelUsage } from "@/lib/types/database";

/**
 * One attempt at one piece of advice (ADR-0009): a channel draft for an alert or a
 * Launch Blueprint, or the Blueprint's launch plan (ADR-0010).
 *
 *   look up (optional, once) -> write -> check -> fix (once) -> draft, or a safe note
 *
 * The model only ever proposes. This file decides what runs, what it may cost, and
 * whether the result is shown. It reads and never writes: saving is the route's job.
 */

/** What differs between kinds of advice. The loop, the limits and the record do not. */
export type AgentTask<T> = {
  system: string;
  /** What the screen says while the first call runs. */
  opening: string;
  /** What the advice rests on before anything is looked up. */
  sources: DraftSource[];
  /** The owner's products it may name. */
  products: string[];
  /** Null when there is nothing to look up. */
  tools: Omit<ToolContext, "signal"> | null;
  turn: (state: TurnState) => { prompt: string; evidence: string };
  shape: (sources: DraftSource[], products: string[]) => object;
  read: (reply: unknown, sources: DraftSource[]) => { draft: T } | { problems: string[] };
  check: (draft: T, seen: { products: string[]; evidence: string }) => string[];
  fallback: (reason: FallbackReason) => FallbackNote;
};

export type AgentInput = PromptInput & {
  check: Omit<DraftCheck, "evidence" | "event">;
  tools: Omit<ToolContext, "signal" | "channel">;
};

/** A draft for one alert on one channel. */
export const alertDraftTask = (input: AgentInput): AgentTask<DraftContent> => ({
  system: systemPrompt(input.event, input.check.stage),
  opening: "Reading the alert and your Store setup",
  sources: ["alert", "store_setup"],
  products: input.check.products,
  tools: { ...input.tools, channel: input.channel },
  turn: (state) => turnPrompt(input, state),
  shape: draftSchema,
  read: readDraft,
  check: (draft, seen) => checkDraft(draft, { ...input.check, event: input.event, ads: input.alert.facts?.ads, ...seen }),
  fallback: (reason) => fallbackNote(input.alert, reason),
});

/** What happened, in the shape `agent_runs` stores. */
export type AgentTrace = Pick<
  AgentRun,
  "model" | "tools_called" | "repair_attempts" | "guardrail_fails" | "tokens_in" | "tokens_out" | "cost_usd" | "latency_ms"
>;

export type AgentResult<T = DraftContent> = { trace: AgentTrace } & (
  | { outcome: "draft"; draft: T }
  | { outcome: "fallback"; note: FallbackNote }
  | { outcome: "error"; message: string }
  | { outcome: "cancelled" }
);

const TOOL_SOURCE: Record<ToolName, DraftSource> = {
  own_products: "own_store",
  competitor_page: "competitor_page",
  channel_research: "channel_research",
};

export type RunOptions = { signal: AbortSignal; onStep?: (label: string) => void; callModel?: typeof geminiJsonWithUsage<unknown> };

export const runChannelAgent = (input: AgentInput, options: RunOptions): Promise<AgentResult> => runAgent(alertDraftTask(input), options);

export async function runAgent<T extends { confidence: DraftConfidence }>(
  task: AgentTask<T>,
  { signal, onStep = () => {}, callModel = geminiJsonWithUsage<unknown> }: RunOptions,
): Promise<AgentResult<T>> {
  const started = Date.now();
  const deadline = AbortSignal.timeout(AGENT_LIMITS.timeoutMs);
  const stop = AbortSignal.any([signal, deadline]);
  const context: ToolContext | null = task.tools && { ...task.tools, signal: stop };

  const trace: AgentTrace = {
    model: modelFor("standard"),
    tools_called: [],
    repair_attempts: 0,
    guardrail_fails: [],
    tokens_in: 0,
    tokens_out: 0,
    cost_usd: 0,
    latency_ms: 0,
  };
  const charge = (usage: ModelUsage | null | undefined, costUsd: number) => {
    trace.tokens_in += usage?.input_tokens ?? 0;
    trace.tokens_out += (usage?.output_tokens ?? 0) + (usage?.thought_tokens ?? 0);
    trace.cost_usd += costUsd;
  };
  const finish = <R extends object>(result: R) => ({ ...result, trace: { ...trace, latency_ms: Date.now() - started } });
  const giveUp = (reason: FallbackReason) => finish({ outcome: "fallback" as const, note: task.fallback(reason) });

  const findings: Finding[] = [];
  const products = [...task.products];
  let rejected: { draft: T | null; problems: string[] } | null = null;

  for (let turn = 1; turn <= AGENT_LIMITS.maxTurns; turn++) {
    if (signal.aborted) return finish({ outcome: "cancelled" });
    if (deadline.aborted || trace.cost_usd >= AGENT_LIMITS.maxRunCostUsd) return giveUp("limits");

    // Lookups are asked for all at once, on the first turn, which always leaves one to fix the draft.
    const tools = turn === 1 && context ? availableTools(context) : [];
    const lookupsLeft = AGENT_LIMITS.maxToolCalls - trace.tools_called.length;
    const sources: DraftSource[] = [...task.sources, ...findings.filter((f) => f.ok).map((f) => TOOL_SOURCE[f.tool])];
    const { prompt, evidence } = task.turn({
      findings,
      tools,
      lookupsLeft,
      turnsLeft: AGENT_LIMITS.maxTurns - turn + 1,
      rejected,
    });
    onStep(rejected ? "Fixing what the checks found" : turn === 1 ? task.opening : "Writing the draft");

    let problems: string[];
    let draft: T | null = null;
    try {
      const reply = await callModel(prompt, replySchema(task.shape(sources, products), tools, lookupsLeft), {
        system: task.system,
        thinking: "low",
        maxOutputTokens: AGENT_LIMITS.maxOutputTokens,
        timeoutMs: AGENT_LIMITS.timeoutMs,
        signal: stop,
      });
      trace.model = reply.model;
      charge(reply.usage, modelCostUsd(reply.model, reply.usage));

      const read = task.read(reply.data, sources);
      const lookups = "draft" in read ? [] : readLookups(reply.data, tools, lookupsLeft);
      if (lookups.length && context) {
        lookups.forEach(({ tool }) => onStep(toolStep(tool, context)));
        for (const result of await Promise.all(lookups.map((request) => runTool(request, context)))) {
          trace.tools_called.push(result.tool);
          charge(result.usage, result.costUsd);
          products.push(...result.products);
          findings.push(result);
        }
        continue;
      }
      if ("draft" in read) {
        draft = read.draft;
        problems = task.check(draft, { products, evidence });
      } else problems = read.problems;
    } catch (error) {
      if (signal.aborted) return finish({ outcome: "cancelled" });
      if (deadline.aborted) return giveUp("limits");
      // Paid for and unusable: cut short, or not JSON. Worth one more try, like any rejected draft.
      if (!(error instanceof GeminiError) || !error.usage) {
        return finish({ outcome: "error", message: error instanceof Error ? error.message : "The draft could not be written." });
      }
      charge(error.usage, modelCostUsd(trace.model, error.usage));
      problems = ["Your reply was cut off or was not valid. Keep every part short."];
    }

    if (draft && problems.length === 0) {
      const lookedUp = findings.some((finding) => finding.ok);
      return finish({ outcome: "draft", draft: draft.confidence === "high" && !lookedUp ? { ...draft, confidence: "medium" as const } : draft });
    }

    trace.guardrail_fails.push(...problems);
    if (trace.repair_attempts >= AGENT_LIMITS.maxRepairs) return giveUp("checks");
    trace.repair_attempts += 1;
    rejected = { draft, problems };
  }
  return giveUp("checks");
}
