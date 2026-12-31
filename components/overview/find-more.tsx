import { LinkRow } from "@/components/ui/link-row";

/**
 * One line about following more competitors, once some are followed. It always leads to the
 * place where that can be done: Store setup with a free slot, Competitors without one.
 */
export function FindMore({ following, limit, suggestions }: { following: number; limit: number; suggestions: number }) {
  const matches = suggestions > 0 ? `${suggestions} more ${suggestions === 1 ? "store matches" : "stores match"} your business. ` : "";
  return following >= limit ? (
    <LinkRow href="/competitors" icon="competitors" hue="blue" title={`You're following ${following} of ${limit} competitors`} note={`${matches}Remove one to follow another.`} />
  ) : (
    <LinkRow href="/store-setup" icon="plus" hue="green" title="Follow another competitor" note={`${matches}You can follow ${limit - following} more.`} />
  );
}
