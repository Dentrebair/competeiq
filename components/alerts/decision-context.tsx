import { BusinessImpact } from "@/components/analysis/business-impact";
import {
  CONTEXT_SOURCE_LABEL,
  contextItems,
  profileChangedSince,
  type ContextSource,
  type DecisionProfile,
} from "@/lib/decision-context";
import { moveChannelLabel } from "@/lib/alert-events";
import { tidyText } from "@/lib/tidy-text";
import type { Alert } from "@/lib/types/database";

/**
 * The pieces that keep the decision chain readable: what changed, why it matters
 * to this brand, what could be done. They are shared by the Alerts and
 * Intelligence views so both answer "what informed this" the same way.
 *
 * None of them calls a model. Everything shown is a field the alert already has
 * or a Store Setup detail the operator can edit.
 */

const SOURCE_TONE: Record<ContextSource, string> = {
  stated: "bg-sev-low-wash text-sev-low",
  store: "bg-surface-sunken text-ink-muted",
  inferred: "bg-sev-medium-wash text-sev-medium",
};

/**
 * Severity and business impact side by side, with one line saying they differ.
 * Severity is set by fixed rules on the competitor's move, and lowered when it touches
 * none of the owner's main products. Business impact is how much it
 * matters to this store. An alert can be one without the other.
 */
export function ScoreExplainer({ alert, brief = false, className = "" }: { alert: Alert; /** Leaves the line out, where many are listed and it is given once. */ brief?: boolean; className?: string }) {
  const scored = typeof alert.impact_score === "number" && Number.isFinite(alert.impact_score);

  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${className}`}>
      <BusinessImpact score={alert.impact_score} />
      {!scored ? (
        <span className="text-sm text-ink-faint">Business impact: not scored for this alert</span>
      ) : null}
      {brief ? null : <ScoreNote />}
    </div>
  );
}

export const ScoreNote = () => (
  <p className="text-sm text-ink-faint">Severity comes from fixed rules about the move. Business impact is how much it matters to your store.</p>
);

/**
 * Which Store Setup details the explanation could draw on, grouped by how far
 * each can be trusted. Renders only for an alert that has an explanation, because
 * listing context beside a reading that does not exist implies it was used.
 *
 * Shows the profile as it is now. The app does not keep the profile an older
 * alert was scored against, so a profile saved since then is called out.
 */
export function BrandContextNote({
  alert,
  profile,
  className = "",
}: {
  alert: Alert;
  profile: DecisionProfile | null;
  className?: string;
}) {
  if (!alert.impact) return null;

  const items = contextItems(profile);

  if (items.length === 0) {
    return (
      <p className={`text-sm text-ink-faint ${className}`}>
        No Store Setup details were available, so this reading is general to the category and not specific to your business.
      </p>
    );
  }

  return (
    <details className={`group text-sm ${className}`}>
      <summary className="cursor-pointer select-none text-ink-muted underline-offset-4 hover:text-ink hover:underline">
        Based on your Store Setup ({items.length} {items.length === 1 ? "detail" : "details"})
      </summary>
      <ul className="mt-2 flex flex-col gap-1.5">
        {items.map((item) => (
          <li key={item.label} className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-medium text-ink">{item.label}:</span>
            <span className="min-w-0 text-ink-muted">{tidyText(item.value)}</span>
            <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${SOURCE_TONE[item.source]}`}>
              {CONTEXT_SOURCE_LABEL[item.source]}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-ink-faint">
        {profileChangedSince(profile, alert)
          ? "Store Setup was saved after this alert was read, so these details may differ from what the reading used."
          : "Edit these in Store Setup. Details marked inferred were not confirmed by you."}
      </p>
    </details>
  );
}

/**
 * The recommended action, or an honest reason there is none. A failed
 * interpretation and "no action warranted" are different, and the first must not
 * read as the second.
 */
export function SuggestedAction({ alert, className = "" }: { alert: Alert; className?: string }) {
  if (alert.recommended_action) {
    const channel = moveChannelLabel(alert.move_channel);
    return (
      <div className={className}>
        {channel ? (
          <span className="mb-1.5 inline-block rounded bg-surface-sunken px-2 py-0.5 text-sm font-medium text-ink-muted">{channel}</span>
        ) : null}
        <p className="text-base font-medium leading-relaxed text-ink">{tidyText(alert.recommended_action)}</p>
      </div>
    );
  }
  return (
    <p className={`text-base text-ink-faint ${className}`}>
      {alert.ai_available
        ? "No single action is recommended for this change."
        : "No action available. The interpretation for this signal did not complete."}
    </p>
  );
}

/**
 * What the system cannot know, stated next to the action. A competitor's move
 * says nothing about the operator's margin or stock, and a price range is not a
 * product match, so verifying those comes before acting.
 */
export function AdvisoryNote({ className = "" }: { className?: string }) {
  return (
    <p className={`text-sm leading-relaxed text-ink-faint ${className}`}>
      Suggestions are not findings. REAL-LEAD does not know your margin or stock, or whether this is the same product
      as one of yours, so check those before acting. Nothing here changes your store.
    </p>
  );
}
