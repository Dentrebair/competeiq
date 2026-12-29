/**
 * What one attempt at a draft may use. Enforced by the harness, never left to the
 * prompt. The PRD's figures, except the time limit: it asks for 15 seconds, which has
 * not been measured against the live model and would turn a slow answer into no answer.
 */
export const AGENT_LIMITS = {
  /** Model calls: look something up, write, and fix once. */
  maxTurns: 3,
  maxToolCalls: 2,
  maxToolRetries: 1,
  maxRepairs: 1,
  maxToolChars: 4000,
  timeoutMs: 45_000,
  toolTimeoutMs: 20_000,
  /** Includes the model's thinking (see lib/gemini.ts). */
  maxOutputTokens: 6000,
  maxRunCostUsd: 0.05,
  /** Per brand, per UTC day. */
  dailyCapUsd: 1,
} as const;
