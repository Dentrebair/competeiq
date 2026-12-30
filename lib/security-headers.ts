/**
 * What the browser is told to refuse, on every page.
 *
 * Two halves. The fixed headers are set for every response in `next.config.ts`. The content
 * rules name a one-time code per page view, so `proxy.ts` writes them: only scripts carrying
 * that code run, and text from a competitor's site that slipped into a page could not.
 */

export const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // A link in an email carries its signed code after the #, which is never sent. This keeps the rest short too.
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=()" },
  // Ignored by browsers over plain http, so it does nothing on a developer's machine.
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

/** Where a page sends the one-time code to the root layout, for the one script written by hand. */
export const NONCE_HEADER = "x-nonce";

export function contentSecurityPolicy(nonce: string, { supabaseUrl, dev = false }: { supabaseUrl?: string; dev?: boolean }): string {
  // Alerts arrive over a live connection straight to Supabase, so it is the one outside address allowed.
  const live = supabaseUrl && URL.canParse(supabaseUrl) ? new URL(supabaseUrl) : null;
  const connect = ["'self'", ...(live ? [live.origin, live.origin.replace(/^http/, "ws")] : []), ...(dev ? ["ws:"] : [])];
  return [
    "default-src 'self'",
    // React rebuilds server errors with eval while developing, and never in production.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Charts set their sizes as inline styles, which a one-time code cannot cover.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    `connect-src ${connect.join(" ")}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
