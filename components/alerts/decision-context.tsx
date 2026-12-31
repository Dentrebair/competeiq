import {
  CONTEXT_SOURCE_LABEL,
  contextItems,
  profileChangedSince,
  type ContextSource,
  type DecisionProfile,
} from "@/lib/decision-context";
import { TAG } from "@/components/ui/tag";
import { tidyText } from "@/lib/tidy-text";
import type { Alert } from "@/lib/types/database";

/** Where a rating came from, and what an AI reading could draw on. Neither calls a model. */

const SOURCE_TONE: Record<ContextSource, string> = {
  stated: "bg-green-wash text-green-ink",
  store: "bg-fill text-ink-muted",
  inferred: "bg-amber-wash text-amber-ink",
};

/** Why a change is rated as it is. Fixed rules decide, and two kinds of older alert are exceptions. */
export function RatingNote({ alert }: { alert: Pick<Alert, "ai_available" | "facts"> }) {
  const from = alert.facts?.lowered_from;
  return (
    <p className="text-sm text-ink-muted">
      {!alert.ai_available
        ? "This older alert was never rated. The change itself is real."
        : from
          ? `Lowered from ${from} to low, because AI found none of your main products competing with it.`
          : "Rated by fixed rules on the kind and size of the change, not by AI."}
    </p>
  );
}

/**
 * Which Store Setup details a reading could draw on, grouped by how far each can be trusted.
 * Shown only beside a reading. The app does not keep the profile as it was when the reading
 * was written, so one saved since then is called out.
 */
export function BrandContextNote({
  writtenAt,
  profile,
  className = "",
}: {
  writtenAt: string;
  profile: DecisionProfile | null;
  className?: string;
}) {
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
            <span className={`${TAG} ${SOURCE_TONE[item.source]}`}>
              {CONTEXT_SOURCE_LABEL[item.source]}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-ink-faint">
        {profileChangedSince(profile, { created_at: writtenAt })
          ? "Store Setup was saved after this was written, so these details may differ from what the reading used."
          : "Edit these in Store Setup. Details marked inferred were not confirmed by you."}
      </p>
    </details>
  );
}
