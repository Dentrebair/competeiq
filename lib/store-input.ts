/**
 * Whether what the operator typed is a web address or a description of their
 * business, so one box can serve both. Pure and client-safe.
 *
 * Deliberately conservative: anything with a space is prose, and a single bare
 * word ("gymshark") is treated as a description rather than guessed into a
 * domain — reading it as `gymshark.com` would silently check the wrong store.
 */

/** Longest description the product will read. The inputs enforce it too, but only the server's check counts. */
export const MAX_DESCRIPTION_CHARS = 400;

/** Longest web address worth reading. */
export const MAX_URL_CHARS = 2048;

export type StoreInputKind = "empty" | "url" | "description";

const URL_LIKE = /^(https?:\/\/)?([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i;

export function classifyStoreInput(raw: string): StoreInputKind {
  const input = raw.trim();
  if (!input) return "empty";
  if (!/\s/.test(input) && URL_LIKE.test(input)) return "url";
  return "description";
}
