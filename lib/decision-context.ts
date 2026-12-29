import {
  CHANNEL_LABEL,
  POSTURE_LABEL,
  PRIORITY_LABEL,
  STAGE_OPTIONS,
  heroProductLabel,
  type MerchantProfile,
} from "@/lib/merchant-profile";
import { normalizeSeverity, type Alert, type BrandProfile } from "@/lib/types/database";

/**
 * Pure logic behind the alert decision view: which Store Setup details informed
 * a reading and how far each can be trusted, and what the priority filter means.
 * No React, no server-only, so the browser can use it.
 */

/** The Store Setup fields the decision view reads. */
export type DecisionProfile = Pick<
  BrandProfile,
  | "name"
  | "catalogue_source"
  | "categories"
  | "product_count"
  | "price_min"
  | "price_max"
  | "currency"
  | "audience"
  | "positioning"
  | "priorities"
  | "notes"
  | "margin_limits"
  | "stock_constraints"
  | "target_customer"
  | "updated_at"
  | keyof MerchantProfile
>;

/** The columns to select for a `DecisionProfile`, so pages and the type cannot drift. */
export const DECISION_PROFILE_COLUMNS =
  "name, catalogue_source, categories, product_count, price_min, price_max, currency, audience, positioning, priorities, notes, margin_limits, stock_constraints, target_customer, updated_at, stage, target_niche, pricing_posture, priority_90d, active_channels, hero_products";

/** Where a detail came from. Stated outranks read, and read outranks inferred. */
export type ContextSource = "stated" | "store" | "inferred";

export type ContextItem = { label: string; value: string; source: ContextSource };

export const CONTEXT_SOURCE_LABEL: Record<ContextSource, string> = {
  stated: "You stated",
  store: "Read from your store",
  inferred: "Inferred, may be wrong",
};

const NOTE_MAX = 140;

function clip(text: string): string {
  const trimmed = text.trim();
  return trimmed.length > NOTE_MAX ? `${trimmed.slice(0, NOTE_MAX - 1)}…` : trimmed;
}

/**
 * The profile details a reading could have leaned on, each with its provenance.
 *
 * Catalogue figures take the source of the catalogue read: a feed or product
 * pages count as read from the store, a read of marketing copy is an inference,
 * and a business with no website described those figures itself. An unknown
 * source is treated as inferred, because claiming it was read would overstate it.
 * Audience and positioning are inferred from the site unless the operator
 * described the business themselves.
 */
export function contextItems(profile: DecisionProfile | null): ContextItem[] {
  if (!profile) return [];

  const described = profile.catalogue_source === "described";
  const catalogueSource: ContextSource = described
    ? "stated"
    : profile.catalogue_source === "confirmed" || profile.catalogue_source === "page_data"
      ? "store"
      : "inferred";

  const items: ContextItem[] = [];
  const stated = (label: string, value: string | null | undefined) => {
    if (value) items.push({ label, value, source: "stated" });
  };
  stated("Stage", profile.stage && STAGE_OPTIONS[profile.stage].label);
  stated("Main goal, next 90 days", profile.priority_90d && PRIORITY_LABEL[profile.priority_90d]);
  stated("Discounts", profile.pricing_posture && POSTURE_LABEL[profile.pricing_posture]);
  stated("Main products", profile.hero_products.map((p) => heroProductLabel(p, profile.currency)).join(", "));
  stated("Sales channels", profile.active_channels.map((c) => CHANNEL_LABEL[c]).join(", "));
  stated("Niche", profile.target_niche);
  if (profile.priorities) items.push({ label: "Priorities", value: clip(profile.priorities), source: "stated" });
  if (profile.notes) items.push({ label: "Notes", value: clip(profile.notes), source: "stated" });
  if (profile.margin_limits) items.push({ label: "Margin or discount limits", value: clip(profile.margin_limits), source: "stated" });
  if (profile.stock_constraints) items.push({ label: "Stock constraints", value: clip(profile.stock_constraints), source: "stated" });
  if (profile.target_customer) items.push({ label: "Target customer", value: clip(profile.target_customer), source: "stated" });
  if (profile.categories?.length) {
    items.push({ label: "Categories", value: profile.categories.join(", "), source: catalogueSource });
  }
  if (typeof profile.price_min === "number" && typeof profile.price_max === "number") {
    const unit = profile.currency ? `${profile.currency} ` : "";
    items.push({
      label: "Price range",
      value: `${unit}${profile.price_min.toFixed(2)} to ${unit}${profile.price_max.toFixed(2)}`,
      source: catalogueSource,
    });
  }
  if (typeof profile.product_count === "number") {
    items.push({ label: "Products", value: String(profile.product_count), source: catalogueSource });
  }
  const profileSource: ContextSource = described ? "stated" : "inferred";
  if (profile.audience) items.push({ label: "Audience", value: clip(profile.audience), source: profileSource });
  if (profile.positioning) items.push({ label: "Positioning", value: clip(profile.positioning), source: profileSource });
  return items;
}

/**
 * Whether Store Setup was saved after this alert was read. The score and the
 * explanation were produced against whatever the profile said then, which this
 * app does not keep, so the details shown can differ from what informed them.
 */
export function profileChangedSince(
  profile: Pick<DecisionProfile, "updated_at"> | null,
  alert: Pick<Alert, "created_at">,
): boolean {
  if (!profile?.updated_at) return false;
  const saved = Date.parse(profile.updated_at);
  const created = Date.parse(alert.created_at);
  return Number.isFinite(saved) && Number.isFinite(created) && saved > created;
}

/** What the priority filter narrows by. Severity and business impact are different measures. */
export type PriorityFilter = "all" | "severity" | "impact";

/** A business-impact score at or above this counts as high. The scale is 0 to 100. */
export const HIGH_IMPACT_SCORE = 70;

export const PRIORITY_FILTER_LABEL: Record<PriorityFilter, string> = {
  all: "All priorities",
  severity: "High severity",
  impact: `High business impact (${HIGH_IMPACT_SCORE}%+)`,
};

/**
 * Severity comes from fixed rules on the competitor's move (ADR-0008). An alert whose interpretation failed has no severity, so it never matches.
 * Business impact is the score against the operator's own context. An alert with
 * no score never matches either: a missing score is not a high or a low one.
 */
export function matchesPriority(
  alert: Pick<Alert, "ai_available" | "severity" | "impact_score">,
  filter: PriorityFilter,
): boolean {
  if (filter === "all") return true;
  if (filter === "severity") {
    if (!alert.ai_available) return false;
    const severity = normalizeSeverity(alert.severity);
    return severity === "critical" || severity === "high";
  }
  return (
    typeof alert.impact_score === "number" &&
    Number.isFinite(alert.impact_score) &&
    alert.impact_score >= HIGH_IMPACT_SCORE
  );
}
