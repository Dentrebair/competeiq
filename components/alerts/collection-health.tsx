import Link from "next/link";

import { Notice } from "@/components/ui/notice";
import { listInWords } from "@/lib/format";
import { isReported } from "@/lib/signal-coverage";
import type { Competitor, SignalConfig } from "@/lib/types/database";

/**
 * Says so when a check failed, because then an empty list is not a quiet day. Nothing while
 * checks work. Whether messages are getting through is shown in Store setup instead.
 */
export function CollectionHealth({ configs, competitors }: { configs: SignalConfig[]; competitors: Pick<Competitor, "id" | "name" | "scope_mode">[] }) {
  const failing = competitors.filter((competitor) =>
    configs.some((config) => config.competitor_id === competitor.id && Boolean(config.last_error) && isReported(config, competitor)),
  );
  if (failing.length === 0) return null;
  return (
    <Notice tone="warning">
      The last check of {listInWords(failing.map(({ name }) => name))} didn&apos;t finish, so changes may be missing.{" "}
      <Link href="/competitors" className="font-medium underline underline-offset-2">
        See what happened
      </Link>
    </Notice>
  );
}
