/** Any address of ours will do: only whether the result stays on it matters. */
const HERE = "https://app.invalid";

/**
 * Where to go after signing in: a path in this app, or the start page.
 *
 * It arrives in the address of the login page, so anyone can write it. It is read the way a
 * browser would, because spotting bad ones by hand misses some: "//evil.example" and
 * "/\evil.example" both leave the site, and so does one with a tab in the middle.
 */
export function safeNext(candidate: unknown): string {
  if (typeof candidate !== "string" || !candidate.startsWith("/")) return "/";
  try {
    const url = new URL(candidate, HERE);
    const path = `${url.pathname}${url.search}${url.hash}`;
    // "/.//evil.example" stays here when read once, and leaves when read again.
    return url.origin === HERE && !path.startsWith("//") ? path : "/";
  } catch {
    return "/";
  }
}
