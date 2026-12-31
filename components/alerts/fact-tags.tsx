import { TAG } from "@/components/ui/tag";
import { adBadge } from "@/lib/alert-events";
import { offerTags } from "@/lib/offer-facts";
import type { Alert } from "@/lib/types/database";

const TONE = {
  alert: "bg-pink-soft text-pink-ink",
  calm: "bg-green-soft text-green-ink",
  plain: "bg-orange-soft text-orange-ink",
  // No colour: "we don't know" is neither good news nor bad.
  unknown: "bg-fill text-ink-muted",
};

/** What was found out about a change besides the change itself: their ads, how usual the sale is, whether shoppers can wait for it. */
export function FactTags({ alert }: { alert: Pick<Alert, "facts"> }) {
  const ads = adBadge(alert.facts);
  return [...(ads ? [ads] : []), ...offerTags(alert.facts)].map(({ label, tone }) => (
    <span key={label} className={`${TAG} ${TONE[tone]}`}>
      {label}
    </span>
  ));
}
