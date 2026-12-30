import type { FetchResult } from "@/lib/store-reader";

/**
 * Whether a product page opens for a shopper, asked before an alert says it sold out.
 *
 * A store having a bad minute, or a page that has been taken down, also looks sold out to a
 * scraper. Being refused proves nothing either way: it is about us, not about the page.
 */
export type PageState = "works" | "gone" | "down" | "unknown";

export function pageState({ status, finalUrl }: Pick<FetchResult, "status" | "finalUrl">): PageState {
  if (status === 404 || status === 410) return "gone";
  if (status >= 500) return "down";
  if (status !== 200) return "unknown";
  let path: string;
  try {
    path = new URL(finalUrl).pathname;
  } catch {
    return "unknown";
  }
  if (/\/products\/[^/]+/.test(path)) return "works";
  // A closed store sends everyone to its password page. Anywhere else means the product left.
  return /\/password\/?$/.test(path) ? "down" : "gone";
}
