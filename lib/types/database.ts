import type { LaunchPlan } from "@/lib/blueprint/plan";
import type { BlueprintReport } from "@/lib/blueprint/report";
import type { DraftContent, DraftFeedback } from "@/lib/agent/draft";
import type { AlertFacts } from "@/lib/alert-events";
import type { AlertAction } from "@/lib/follow-up";
import type { ReviewBrief } from "@/lib/reviews/brief";
import type { MatchPart } from "@/lib/competitor-match";
import type { RunSummary } from "@/lib/pipeline/run-summary";
import type { RunScope } from "@/lib/pipeline/run-scope";
import type { ScopeColumns } from "@/lib/monitoring-scope";
import type { MerchantProfile, SalesChannel } from "@/lib/merchant-profile";
import type { CompatEvidence, CompatResult, CompatStatus } from "@/lib/store-compat";

/**
 * Database types, hand-authored to match the live Supabase schema.
 *
 * Baseline: supabase/00-existing-schema.reference.sql (the pipeline's tables)
 * Additions: supabase/01-app-layer.sql (read state, dedupe, digests)
 *
 * Once the Supabase CLI is linked, replace this file with generated output:
 *   npx supabase gen types typescript --project-id <ref> > lib/types/database.ts
 * Until then it is kept in step by hand — if you change the schema, change this.
 */

/**
 * `severity` is free text in the database, not an enum, so the app cannot assume
 * what arrives. These are the values the UI knows how to render; anything else
 * falls back rather than blanking a row over a string it has not seen.
 */
export type Severity = "critical" | "high" | "medium" | "low";

/**
 * How sure WF-02's interpretation was. Distinct from severity: a critical alert
 * can be low-confidence (the diff was ambiguous) and a low one can be certain.
 *
 * Null is a real and common value — every alert written before the column
 * existed has none — which is why there is no fallback member here. Unknown
 * confidence is not "medium confidence".
 */
export type Confidence = "high" | "medium" | "low";

/** Most to least urgent — drives sorting and the colour ramp. */
export const SEVERITY_ORDER: readonly Severity[] = [
  "critical",
  "high",
  "medium",
  "low",
] as const;

const KNOWN_SEVERITIES = new Set<string>(SEVERITY_ORDER);

// Signal-type helpers (isKnownSignalType, signalTypeLabel, SIGNAL_TYPE_LABELS)
// live in lib/signals.ts alongside the vocabulary itself. Import them from there.

/**
 * Coerce a raw database severity into one the UI can style.
 *
 * Accepts anything, including null/undefined. The column is NOT NULL in Postgres,
 * but this also runs against Realtime payloads, which are not guaranteed to carry
 * every column — an oversized or partially-authorised payload arrives with fields
 * missing. Typing the parameter as `string` was a promise the runtime could not
 * keep, and the result was a TypeError that took down the whole feed rather than
 * degrading one row.
 *
 * Falls back to "medium" rather than throwing: an unrecognised severity is a
 * prompt or workflow problem, and dropping the alert would hide a real signal
 * from the operator over a formatting detail.
 */
export function normalizeSeverity(raw: string | null | undefined): Severity {
  if (typeof raw !== "string") return "medium";
  const value = raw.trim().toLowerCase();
  return KNOWN_SEVERITIES.has(value) ? (value as Severity) : "medium";
}

/**
 * Coerce a raw confidence value into one the UI can style, or null.
 *
 * Deliberately returns null rather than falling back to a member, unlike
 * normalizeSeverity. Severity has to resolve to something because the alert must
 * be rendered somewhere on the ramp; confidence does not — "we do not know how
 * sure that was" is a truthful answer and the UI should simply omit the chip.
 * Substituting "medium" would assert a certainty rating nothing produced.
 */
export function normalizeConfidence(raw: string | null | undefined): Confidence | null {
  if (typeof raw !== "string") return null;
  const value = raw.trim().toLowerCase();
  return value === "high" || value === "medium" || value === "low" ? value : null;
}

/**
 * Signal vocabulary comes from lib/signals.ts, which deliberately has no
 * `server-only` marker.
 *
 * This module is reachable from lib/supabase/client.ts, which is a Client
 * Component. Importing the vocabulary through a server-only module (like
 * an app-only module like lib/supabase/server.ts) would pull `server-only` into the browser bundle and fail
 * the build.
 */
export type { SignalType } from "@/lib/signals";
import type { SignalType } from "@/lib/signals";

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

export type DigestStatus = "generating" | "ready" | "failed";

/* ===========================================================================
 * Row shapes below are declared with `type`, NOT `interface`. Do not "tidy"
 * them into interfaces.
 *
 * supabase-js constrains every table to `GenericTable`, whose `Row` must extend
 * `Record<string, unknown>`. A type alias gets an implicit index signature and
 * satisfies that; an interface does not, because it can be reopened by
 * declaration merging and so TypeScript will not assume its key set is closed.
 *
 * The failure is silent and misleading: the table quietly stops satisfying the
 * constraint, the relation collapses, and every `.update()` / `.insert()` on it
 * resolves to `never`. The error then surfaces at the call site —
 * "Argument of type '{ is_read: boolean; ... }' is not assignable to parameter
 * of type 'never'" — pointing at app/actions/*.ts rather than at this file.
 * =========================================================================== */

/** digests.priority_action — mirrors the WF-03 JSON schema. */
export type PriorityAction = {
  action: string;
  why_now: string;
  competitor: string;
  related_alert_ids: string[];
}

/** One entry in digests.patterns. */
export type DigestPattern = {
  pattern: string;
  competitors_involved: string[];
  evidence_alert_ids: string[];
}

/**
 * Token accounting for one model call. Gemini reports thinking separately from the
 * answer, and both are billed, so both are kept.
 *
 * The two `cache_*` fields exist only on rows written before the move from Claude,
 * so those still type-check.
 */
export type ModelUsage = {
  input_tokens?: number;
  output_tokens?: number;
  thought_tokens?: number;
  cached_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}

export type Competitor = {
  id: string;
  name: string;
  domain: string;
  url: string;
  active: boolean;
  created_at: string;
  /** Goes up each time a choice of products is saved. Set by a trigger, never written by the app (supabase/30). */
  scope_version: number;
  /** Whether checks run without anyone pressing Run now. Off until the owner switches it on (supabase/32). */
  auto_check: boolean;
  /** Where their Meta ads are looked up. Null: the page their own site links to is used (supabase/37). */
  facebook_page_url: string | null;
} & ScopeColumns

export type ScrapeRunStatus = "running" | "processing" | "succeeded" | "failed";

/**
 * One row per Apify run start_scrape started. Not a long-lived table (see
 * supabase/08-scrape-runs.sql) — this is "what is Run Now doing right now",
 * not a run history. The browser reads it read-only (added in
 * supabase/11-run-progress-and-delete.sql) purely to show progress; only the
 * worker writes it.
 */
export type ScrapeRun = {
  run_id: string;
  competitor_id: string;
  started_at: string;
  status: ScrapeRunStatus;
  error: string | null;
  updated_at: string;
  /**
   * Apify's own literal terminal word (SUCCEEDED/FAILED/TIMED_OUT/ABORTED),
   * or one of two synthetic values for a failure Apify never confirmed
   * (UNREACHABLE, HUNG — see supabase/18). Null when the pipeline's own
   * processing failed after Apify itself succeeded — that fault is ours,
   * not Apify's, and this column correctly has nothing to say about it.
   */
  apify_status: string | null;
  dataset_id: string | null;
  completed_at: string | null;
  retry_count: number;
  /** What the run pulled from the store (supabase/27). Null until it succeeds, and on earlier runs. */
  collected: RunSummary | null;
  /** The choice of products this run was started with (supabase/30). Null on earlier and refused runs. */
  scope: RunScope | null;
}

/**
 * The live/paused switch (supabase/07-pipeline-worker.sql). A singleton row —
 * `mode` is flipped by hand in the SQL editor, never by app or worker code.
 * The app reads it read-only, to decide whether the limits
 * (competitor cap, forced cadence, Run Now cooldown) are active yet: they stay
 * off during `paused` so testing is never throttled, and switch on the same
 * moment the operator flips this to `live` for the unrelated reason of
 * letting competitors' own schedules start firing unattended.
 */
export type PipelineState = {
  mode: "live" | "paused";
  heartbeat_at: string | null;
}

export type Alert = {
  /** bigint sequence, not uuid. Arrives as a JS number. */
  id: number;
  created_at: string;
  /** Which pipeline produced this — "worker" now; "WF-02" on rows from before cutover. */
  workflow: string;
  execution_id: string | null;
  competitor_id: string | null;
  /** Denormalised, so the alert survives the competitor being deleted. */
  competitor_name: string;
  /**
   * One vocabulary across the whole system: the value here is the same string as
   * the `signal_configs` row that triggered the monitoring. There is no
   * translation between "what we monitor" and "what happened".
   *
   * Still `text` in the database rather than an enum, so this type is a promise
   * the app makes, not one Postgres enforces. Guard with `isKnownSignalType()`
   * before using it as a lookup key.
   */
  signal_type: SignalType;
  severity: string;
  summary: string;
  recommended_action: string | null;

  // Pricing-surface detail. Null for non-product signals.
  product_title: string | null;
  product_handle: string | null;
  product_url: string | null;
  currency: string | null;
  previous_price: number | null;
  current_price: number | null;
  delta_pct: number | null;

  /**
   * false when the model call failed or was skipped. Such an alert is
   * unclassified, not low-priority — the UI must not present it as graded.
   */
  ai_available: boolean;

  // Added by 05-intelligence-layer.sql. Both owned by the worker.

  /**
   * Two or three sentences on what this change does to the operator's position.
   * Null on every alert written before WF-02 gained the field, and on any alert
   * where the model call failed — so treat absence as "not available", never as
   * "no impact".
   */
  impact: string | null;
  /** 0–100: how much this matters to the operator's business, judged against their saved context (supabase/26). Null when not scored. */
  impact_score: number | null;

  /**
   * How sure the interpretation was: "high" | "medium" | "low", or null.
   *
   * Constrained by a CHECK in 05, but still typed loosely here because this also
   * describes Realtime payloads, which are not guaranteed to carry every column.
   * Pass it through normalizeConfidence() rather than indexing a style map with
   * it directly.
   */
  confidence: string | null;

  // Added by 01-app-layer.sql
  is_read: boolean;
  read_at: string | null;
  dedupe_key: string | null;

  // Added by 33-growth-alerts.sql, all owned by the worker. Null on older alerts.

  /** What the signal turned out to be (lib/alert-events.ts). */
  event: string | null;
  facts: AlertFacts | null;
  /** The owner's main product this competes with, exactly as they named it. */
  matched_product: string | null;
  /** Where the suggested move happens: "store" or a sales channel. */
  move_channel: string | null;
}

export type Digest = {
  id: string;
  status: DigestStatus;
  headline: string | null;
  priority_action: PriorityAction | null;
  patterns: DigestPattern[];
  quiet_competitors: string[];
  /** bigint[] — matches alerts.id */
  alert_ids: number[];
  alert_count: number | null;
  period_start: string | null;
  period_end: string | null;
  model_usage: ModelUsage | null;
  error: string | null;
  requested_at: string;
  generated_at: string | null;
  created_at: string;
}

/**
 * Per-signal monitoring config. Added by supabase/02-signal-configs.sql.
 *
 * `signal_type` is typed from SignalType in lib/signals.ts rather than
 * redeclared, so a rename cannot drift between that vocabulary and this table.
 */
export type SignalConfig = {
  id: string;
  competitor_id: string;
  signal_type: SignalType;
  /** Hours between runs; converted to a pg-boss cron via lib/scheduling.ts. 1–168. */
  frequency_hours: number;
  enabled: boolean;
  last_run_at: string | null;
  last_error: string | null;
  /** When this signal last detected a change (alert generated). null = never changed. */
  last_change_at: string | null;
  /** When this signal was last checked in any run (regardless of result). */
  last_checked_at: string | null;
  /** Number of times this signal changed in the last 30 days. */
  change_count_30d: number;
  created_at: string;
  updated_at: string;
}

/* ===========================================================================
 * Added by 05-intelligence-layer.sql.
 *
 * Ownership inverts here. In everything above, the worker produces and the app
 * reads; these five are produced by the APP, because chat and on-demand analysis are
 * its own model calls. The Insert/Update shapes below mirror the column grants
 * in 05 exactly — anything absent from them is absent from the grant too, and
 * writing it fails at the database rather than in review.
 * =========================================================================== */

/**
 * How the operator's catalogue was read during onboarding.
 *
 * `confirmed`  — the platform handed over a product feed. Fact.
 * `page_data`  — sitemap plus the structured product markup storefronts publish
 *                for search engines. Sampled, but real.
 * `inferred`   — neither available; the site was read and interpreted. A guess.
 *
 * The UI must surface this. At `confirmed` the review step is a formality; at
 * `inferred` it is the entire point of the screen.
 */
export type CatalogueSource = "confirmed" | "page_data" | "inferred" | "described";

/**
 * The operator's own business. Exactly one row, enforced by a unique constraint
 * on `singleton` rather than by convention.
 *
 * Every field here exists to stop the model reasoning about the operator's position
 * from competitor data alone. Automated alert interpretation, generate_digest,
 * competitor discovery, chat and deeper analysis all use this profile as context.
 *
 * `audience` and `positioning` are always inferred, at every catalogue_source
 * tier — no storefront publishes machine-readable positioning. Do not render
 * them with the same certainty as the catalogue figures.
 */
export type FeedbackVerdict = "useful" | "not_useful" | "acted_on" | "no_time" | "drove_results" | "no_results";
export type FeedbackReason = "wrong_priority" | "not_enough_evidence" | "missing_constraint" | "not_relevant" | "other";

/**
 * What the operator did with one suggested option. Evidence about preference:
 * `choice = 'chosen'` is not proof the option worked, and `outcome` is only ever
 * the operator's own later answer.
 */
/** One of the owner's own rules for what the app may suggest. Null channel: everywhere. */
export type BrandRule = {
  id: string;
  brand_id: string;
  channel: SalesChannel | null;
  rule_text: string;
  created_at: string;
}

/** One attempt at a channel draft, whatever became of it. Written once, never changed. */
export type AgentRun = {
  trace_id: string;
  brand_id: string;
  trigger_type: "alert" | "blueprint";
  alert_id: number | null;
  blueprint_id: string | null;
  purpose: "channel_draft" | "launch_plan" | "product_groups" | null;
  channel: SalesChannel | null;
  model: string;
  outcome: "draft" | "fallback" | "error" | "cancelled";
  tools_called: string[];
  repair_attempts: number;
  guardrail_fails: string[];
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  latency_ms: number;
  created_at: string;
}

/** A draft that passed the checks. Writing another keeps this one; the newest is shown. */
export type ChannelDraft = {
  id: string;
  trace_id: string;
  brand_id: string;
  /** What it was written for: an alert or a Blueprint, never both. */
  alert_id: number | null;
  blueprint_id: string | null;
  event: string | null;
  channel: SalesChannel;
  draft: DraftContent;
  feedback: DraftFeedback | null;
  feedback_at: string | null;
  created_at: string;
}

/** A Launch Blueprint (supabase/35). The worker writes the comparison, the app adds the plan. */
export type Blueprint = {
  id: string;
  brand_id: string;
  status: "generating" | "ready" | "failed";
  report: BlueprintReport | null;
  error: string | null;
  requested_at: string;
  generated_at: string | null;
  plan: LaunchPlan | null;
  plan_at: string | null;
  plan_feedback: DraftFeedback | null;
  plan_feedback_at: string | null;
}

export type AgentCacheEntry = { brand_id: string; key: string; value: string; expires_at: string }

export type OptionFeedback = {
  alert_id: number;
  approach: string;
  choice: "chosen" | "skipped" | "rejected";
  reason: FeedbackReason | null;
  outcome: "helped" | "did_not_help" | "too_early" | null;
  chosen_at: string | null;
  created_at: string;
  updated_at: string;
}

/** One customer of the app, and what it may use (supabase/36). A login sees only its own. */
export type BrandRow = {
  id: string;
  name: string;
  active: boolean;
  max_competitors: number;
  max_checks_per_day: number;
  max_ai_usd_per_day: number;
  /** Paid extras, each 0 for off (supabase/37). */
  max_ad_checks_per_month: number;
  max_review_briefs_per_month: number;
  show_stock_counts: boolean;
  created_at: string;
}

/** Where a brand wants its alerts sent. The Slack address itself can be saved but never read. */
export type BrandDelivery = {
  brand_id: string;
  email: string | null;
  email_on: boolean;
  slack_connected: boolean;
  weekly_on: boolean;
  updated_at: string;
}

/** One message to one place. Written by the worker. */
export type Delivery = {
  id: string;
  brand_id: string;
  channel: "email" | "slack";
  kind: "alert" | "check_in" | "weekly" | "test";
  alert_id: number | null;
  dedupe_key: string;
  status: "sending" | "sent" | "failed";
  error: string | null;
  created_at: string;
  updated_at: string;
}

/** The first thing an owner did with an alert, which is what makes it worth asking how it went. */
export type AlertFollowUp = {
  alert_id: number;
  brand_id: string;
  first_action: AlertAction;
  source: "app" | "email" | "slack";
  first_action_at: string;
  draft_id: string | null;
  asked_at: string | null;
}

/** What a competitor's unhappy customers say. Written by the worker. */
export type ReviewBriefRow = {
  id: string;
  brand_id: string;
  competitor_id: string;
  status: "generating" | "ready" | "failed";
  brief: ReviewBrief | null;
  error: string | null;
  run_id: string | null;
  requested_at: string;
  generated_at: string | null;
}

/** What a brand's checks and AI use cost. Added to, never changed. */
export type UsageEntry = {
  id: number;
  brand_id: string;
  kind: "check_started" | "check_cost" | "ai" | "ad_check" | "review_brief";
  purpose: string | null;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  run_id: string | null;
  created_at: string;
}

/** The operator's verdict on one alert's recommendation. App-owned; the worker never reads it. */
export type RecommendationFeedback = {
  alert_id: number;
  verdict: FeedbackVerdict;
  reason: FeedbackReason | null;
  created_at: string;
  updated_at: string;
}

export type BrandProfile = {
  id: string;
  singleton: boolean;
  /** Null when the operator described their business instead of reading a site — see catalogue_source 'described'. */
  url: string | null;
  name: string | null;
  platform: string | null;
  catalogue_source: CatalogueSource | null;
  categories: string[];
  product_count: number | null;
  price_min: number | null;
  price_max: number | null;
  currency: string | null;
  audience: string | null;
  positioning: string | null;
  /** The operator's own words. A re-read of the store never overwrites these. */
  priorities: string | null;
  notes: string | null;
  /** Optional answers to the follow-up questions. The operator's own words. */
  margin_limits: string | null;
  stock_constraints: string | null;
  target_customer: string | null;
  last_read_at: string | null;
  created_at: string;
  updated_at: string;
} & MerchantProfile;

/** What a verification fetch actually found on a suggested competitor's site. */
export type SuggestionEvidence = {
  platform?: string;
  product_count?: number;
  price_min?: number;
  price_max?: number;
  currency?: string;
  overlapping_categories?: string[];
}

/**
 * A competitor onboarding proposed.
 *
 * `verified` is the load-bearing field: a model will happily invent a plausible
 * domain that does not resolve, or one that resolves to a blog with nothing to
 * scrape. Only verified rows should reach the review screen — an unmonitorable
 * competitor is worse than no suggestion, because it fails days later in
 * silence.
 *
 * Rows persist after dismissal so the same site is not proposed again.
 */
export type CompetitorSuggestion = {
  id: string;
  domain: string;
  name: string;
  url: string;
  platform: string | null;
  verified: boolean;
  evidence: SuggestionEvidence;
  rationale: string | null;
  /** 'filtered' = scored below the display threshold; kept only so it is never proposed again. */
  status: "suggested" | "accepted" | "dismissed" | "filtered";
  /** Whole percent against the operator's brand profile. Null when there was no profile to compare with. */
  match_score: number | null;
  match_breakdown: MatchPart[];
  /** The pre-Apify check found at suggestion time. `{}` for rows from before it existed. */
  compat: Partial<CompatResult>;
  created_at: string;
  updated_at: string;
}

/** The worker's check of a competitor's site, re-run before every Apify run (supabase/22). */
export type CompetitorCompat = {
  competitor_id: string;
  status: CompatStatus;
  reasons: string[];
  /** What the feed can deliver (supabase/25). Null until a check has measured it. */
  evidence: CompatEvidence | null;
  checked_at: string;
}

/** One alternative course of action. The tradeoff is what makes it choosable. */
export type AlertAlternative = {
  approach: string;
  action: string;
  tradeoff: string;
}

/**
 * The second pass over one alert: alternatives and a fuller impact reading,
 * generated only when the operator asks.
 *
 * A row exists or it does not — which is cleaner than a nullable column that
 * could equally mean "not requested" or "the call failed". One per alert;
 * regenerating replaces it via upsert on alert_id.
 */
export type AlertAnalysis = {
  id: string;
  alert_id: number;
  alternatives: AlertAlternative[];
  deeper_impact: string | null;
  model: string | null;
  usage: ModelUsage | null;
  created_at: string;
}

/**
 * A chat thread, anchored to an alert or a briefing.
 *
 * The anchor is required by a CHECK constraint, not just by convention: a
 * conversation attached to nothing has no evidence to reason from, which is the
 * exact failure mode scoped chat exists to avoid.
 */
export type Conversation = {
  id: string;
  alert_id: number | null;
  digest_id: string | null;
  blueprint_id: string | null;
  /** Where on the screen it was opened from — 'impact', 'recommendation', … */
  anchor: string | null;
  title: string | null;
  created_at: string;
  updated_at: string;
}

export type Message = {
  id: string;
  conversation_id: string;
  role: "user" | "assistant";
  content: string;
  /**
   * True when the reply was cut short. Without this a dropped stream is
   * indistinguishable from the model trailing off mid-thought, and the transcript
   * stops being trustworthy as a record.
   */
  truncated: boolean;
  created_at: string;
}

/**
 * `competitor_products` is deliberately absent. RLS grants the app's roles no
 * policy on it, so the app cannot read it — it is the worker's price-diffing
 * state (the Baseline), and the app gets product detail from the denormalised
 * product_* columns on alerts.
 * Adding a type here would imply the app has access it does not have.
 */

/**
 * The shape here must structurally satisfy supabase-js's `GenericSchema`, which
 * requires `Relationships` on every table and `Views` / `Enums` /
 * `CompositeTypes` on the schema — the keys `supabase gen types` always emits.
 *
 * Omitting any of them does not produce a helpful error. The schema silently
 * fails the generic constraint, supabase-js falls back, and every `.insert()` /
 * `.update()` argument resolves to `never` — surfacing far away as
 * "Argument of type '{...}' is not assignable to parameter of type 'never'".
 *
 * `Relationships: []` is honest here: we never use PostgREST's embedded-resource
 * syntax (`select("*, competitors(name)")`), because `competitor_name` is
 * denormalised onto alerts.
 */
export interface Database {
  public: {
    Tables: {
      competitors: {
        Row: Competitor;
        Insert: Pick<Competitor, "name" | "domain" | "url"> &
          Partial<Pick<Competitor, "id" | "active" | "facebook_page_url"> & ScopeColumns>;
        Update: Partial<Pick<Competitor, "name" | "domain" | "url" | "active" | "auto_check" | "facebook_page_url"> & ScopeColumns>;
        Relationships: [];
      };
      alerts: {
        Row: Alert;
        /**
         * The app never inserts alerts — the worker does, as pipeline_worker.
         *
         * `Record<string, never>` rather than `never`: supabase-js requires each
         * table to satisfy `GenericTable`, whose `Insert` must extend
         * `Record<string, unknown>`. A bare `never` fails that constraint, the
         * whole relation collapses, and *every* operation on the table — update
         * included — resolves to `never` with an error that points at the call
         * site rather than at this file.
         *
         * This type still rejects any real insert payload, and the database
         * grants are the actual enforcement.
         */
        Insert: Record<string, never>;
        /** Column privileges restrict authenticated updates to these two. */
        Update: Partial<Pick<Alert, "is_read" | "read_at">>;
        Relationships: [];
      };
      signal_configs: {
        Row: SignalConfig;
        /**
         * `last_run_at` and `last_error` are absent on purpose — the worker owns
         * them. The app declares desired state (which signals, how often); the
         * worker reconciles the pg-boss schedule and writes run status back.
         * Column grants in 03-ownership-hardening.sql enforce this at the
         * database, so a mistake here fails rather than silently clobbering
         * status the worker's health bar depends on.
         */
        Insert: Pick<SignalConfig, "competitor_id" | "signal_type"> &
          Partial<Pick<SignalConfig, "id" | "frequency_hours" | "enabled">>;
        Update: Partial<Pick<SignalConfig, "frequency_hours" | "enabled">>;
        Relationships: [];
      };
      digests: {
        Row: Digest;
        /** The app inserts only the lock row; the worker fills in the content. */
        Insert: { status?: "generating" };
        /** The worker owns digest content. Same GenericTable reason as alerts.Insert. */
        Update: Record<string, never>;
        Relationships: [];
      };
      /** Read-only for the app (supabase/11) — the worker owns every write. */
      scrape_runs: {
        Row: ScrapeRun;
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };

      /** Worker-owned (supabase/22); the app only reads it. */
      competitor_compat: {
        Row: CompetitorCompat;
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };

      /** Read-only for the app (supabase/07) — flipped by hand in the SQL editor. */
      pipeline_state: {
        Row: PipelineState;
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };

      /* --- Added by 05-intelligence-layer.sql -------------------------------
       * Each Insert/Update below mirrors a column grant in 05. `id`,
       * `created_at`, `updated_at` and `singleton` are absent throughout: they
       * are set by defaults and the touch_updated_at trigger, and the app is not
       * granted them. Adding one here would type-check and then fail at runtime.
       * -------------------------------------------------------------------- */

      brand_profile: {
        Row: BrandProfile;
        Insert: Pick<BrandProfile, "url"> &
          Partial<
            Pick<
              BrandProfile,
              | "name" | "platform" | "catalogue_source" | "categories"
              | "product_count" | "price_min" | "price_max" | "currency"
              | "audience" | "positioning" | "priorities" | "notes"
              | "margin_limits" | "stock_constraints" | "target_customer"
              | "last_read_at"
              | keyof MerchantProfile
            >
          >;
        Update: Partial<
          Pick<
            BrandProfile,
            | "url" | "name" | "platform" | "catalogue_source" | "categories"
            | "product_count" | "price_min" | "price_max" | "currency"
            | "audience" | "positioning" | "priorities" | "notes"
            | "margin_limits" | "stock_constraints" | "target_customer"
            | "last_read_at"
            | keyof MerchantProfile
          >
        >;
        Relationships: [];
      };

      competitor_suggestions: {
        Row: CompetitorSuggestion;
        Insert: Pick<CompetitorSuggestion, "domain" | "name" | "url"> &
          Partial<
            Pick<
              CompetitorSuggestion,
              | "platform"
              | "verified"
              | "evidence"
              | "rationale"
              | "status"
              | "match_score"
              | "match_breakdown"
              | "compat"
            >
          >;
        /** `domain` is deliberately not updatable — it is the dedupe key. */
        Update: Partial<
          Pick<
            CompetitorSuggestion,
            | "name"
            | "url"
            | "platform"
            | "verified"
            | "evidence"
            | "rationale"
            | "status"
            | "match_score"
            | "match_breakdown"
            | "compat"
          >
        >;
        Relationships: [];
      };

      /** Limits are changed in the SQL editor, never by the app. */
      brands: {
        Row: BrandRow;
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };

      usage_log: {
        Row: UsageEntry;
        Insert: { kind: "ai" } & Pick<UsageEntry, "purpose" | "model" | "tokens_in" | "tokens_out" | "cost_usd">;
        Update: Record<string, never>;
        Relationships: [];
      };

      brand_rules: {
        Row: BrandRule;
        Insert: Pick<BrandRule, "rule_text"> & Partial<Pick<BrandRule, "channel">>;
        Update: Record<string, never>;
        Relationships: [];
      };

      agent_runs: {
        Row: AgentRun;
        Insert: Omit<AgentRun, "trace_id" | "brand_id" | "created_at" | "alert_id" | "blueprint_id"> &
          Partial<Pick<AgentRun, "alert_id" | "blueprint_id">>;
        Update: Record<string, never>;
        Relationships: [];
      };

      channel_drafts: {
        Row: ChannelDraft;
        Insert: Pick<ChannelDraft, "trace_id" | "event" | "channel" | "draft"> &
          Partial<Pick<ChannelDraft, "alert_id" | "blueprint_id">>;
        Update: Partial<Pick<ChannelDraft, "feedback" | "feedback_at">>;
        Relationships: [];
      };

      blueprints: {
        Row: Blueprint;
        /** The app only opens the row; the worker fills in the comparison. */
        Insert: { status?: "generating" };
        Update: Partial<Pick<Blueprint, "plan" | "plan_at" | "plan_feedback" | "plan_feedback_at">>;
        Relationships: [];
      };

      /** The Slack address can be written but never read back; `slack_connected` says there is one. */
      brand_delivery: {
        Row: BrandDelivery;
        Insert: Partial<Pick<BrandDelivery, "email_on" | "weekly_on"> & { slack_webhook: string | null }>;
        Update: Partial<Pick<BrandDelivery, "email_on" | "weekly_on"> & { slack_webhook: string | null }>;
        Relationships: [];
      };

      /** Worker-owned: one row per message. */
      deliveries: {
        Row: Delivery;
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };

      /** The first thing an owner did with an alert. */
      alert_follow_ups: {
        Row: AlertFollowUp;
        Insert: Pick<AlertFollowUp, "alert_id" | "first_action"> & Partial<Pick<AlertFollowUp, "draft_id">>;
        Update: Partial<Pick<AlertFollowUp, "draft_id">>;
        Relationships: [];
      };

      /** Opened by `request_review_brief`, filled in by the worker. */
      review_briefs: {
        Row: ReviewBriefRow;
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };

      agent_cache: {
        Row: AgentCacheEntry;
        Insert: Pick<AgentCacheEntry, "key" | "value" | "expires_at">;
        Update: Partial<Pick<AgentCacheEntry, "key" | "value" | "expires_at">>;
        Relationships: [];
      };

      option_feedback: {
        Row: OptionFeedback;
        Insert: Pick<OptionFeedback, "alert_id" | "approach" | "choice"> &
          Partial<Pick<OptionFeedback, "reason" | "outcome" | "chosen_at">>;
        Update: Partial<Pick<OptionFeedback, "alert_id" | "approach" | "choice" | "reason" | "outcome" | "chosen_at">>;
        Relationships: [];
      };

      recommendation_feedback: {
        Row: RecommendationFeedback;
        Insert: Pick<RecommendationFeedback, "alert_id" | "verdict"> & Partial<Pick<RecommendationFeedback, "reason">>;
        Update: Partial<Pick<RecommendationFeedback, "alert_id" | "verdict" | "reason">>;
        Relationships: [];
      };

      alert_analyses: {
        Row: AlertAnalysis;
        Insert: Pick<AlertAnalysis, "alert_id"> &
          Partial<Pick<AlertAnalysis, "alternatives" | "deeper_impact" | "model" | "usage">>;
        Update: Partial<
          Pick<AlertAnalysis, "alternatives" | "deeper_impact" | "model" | "usage">
        >;
        Relationships: [];
      };

      conversations: {
        Row: Conversation;
        /**
         * A CHECK requires one of alert_id, digest_id and blueprint_id. All are optional here because
         * TypeScript cannot express "at least one of these" without a union that
         * makes every call site awkward — the database is the enforcement.
         */
        Insert: Partial<Pick<Conversation, "alert_id" | "digest_id" | "blueprint_id" | "anchor" | "title">>;
        /** The anchor is set once and never moved; only the title is editable. */
        Update: Partial<Pick<Conversation, "title">>;
        Relationships: [];
      };

      messages: {
        Row: Message;
        Insert: Pick<Message, "conversation_id" | "role" | "content"> &
          Partial<Pick<Message, "truncated">>;
        /**
         * Append-only, matching the absent UPDATE policy in 05. A transcript
         * that can be edited afterwards is worthless as a record of what was
         * actually said.
         */
        Update: Record<string, never>;
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      reap_stale_digests: {
        Args: { max_age?: string };
        Returns: number;
      };
      ai_spent_today: {
        Args: Record<string, never>;
        Returns: number;
      };
      claim_check: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      reap_stale_blueprints: {
        Args: { max_age?: string };
        Returns: number;
      };
      request_access: {
        Args: { p_email: string; p_store: string | null };
        Returns: boolean;
      };
      request_review_brief: {
        Args: { p_competitor: string };
        Returns: { brief_id: string | null; outcome: "unknown" | "off" | "saved" | "limit" | "claimed" }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
}
