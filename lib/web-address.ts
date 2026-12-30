/** An address that is safe to put behind a link, or null. Only the web: never "javascript:" and the like. */
export function webAddress(href: string | null | undefined): string | null {
  if (!href) return null;
  try {
    const url = new URL(href);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}
