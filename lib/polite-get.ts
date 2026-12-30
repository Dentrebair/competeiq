import { get, type FetchResult } from "@/lib/store-reader";

/**
 * Opening several pages of one store without being refused. A real store turned away three
 * requests at once, so callers ask for one at a time with `PAUSE_MS` in between.
 */

export type Pause = (ms: number) => Promise<void>;

export const PAUSE_MS = 1_000;
const TOO_MANY_WAIT_MS = 4_000;

export const wait: Pause = (ms) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Read a page, and once more after a wait when the store says to slow down. */
export async function politeGet(url: string, pause: Pause = wait): Promise<FetchResult> {
  const page = await get(url);
  if (page.status !== 429) return page;
  await pause(TOO_MANY_WAIT_MS);
  return get(url);
}
