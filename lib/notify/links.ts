import { createHmac, timingSafeEqual } from "node:crypto";

import { calculatorStart, type CalculatorStart } from "@/lib/calculator/start";
import { webAddress } from "@/lib/web-address";

/**
 * Links in emails and Slack messages that the app can trust without a login.
 *
 * Whoever holds one can do the one thing it says, for one alert, until it runs out: open an
 * address we chose, see public figures in the calculator, or answer how it went. The address is inside the signature, so a link
 * cannot be edited into one that sends people elsewhere.
 *
 * The token goes after a "#", which browsers never send to a server, so it stays out of
 * every log. The page at /go posts it back (app/go/page.tsx).
 */

export type LinkSource = "email" | "slack";

export type LinkClaim = {
  brandId: string;
  alertId: number;
  source: LinkSource;
} & (
  | { act: "open"; what: "rival_link" | "ad_link"; href: string }
  /** Public facts only: whoever the message is forwarded to can open it. */
  | { act: "calculate"; start: CalculatorStart }
  /** Asked a day after they used an alert, or a week after they acted on it. */
  | { act: "answer"; ask: "how" | "result"; title: string }
);

const VALID_DAYS = 30;
const MIN_SECRET = 32;
const TITLE_CHARS = 120;

/** The key both services share. Too short is treated as missing: a guessable key signs nothing. */
export function linkSecret(): string | null {
  const secret = process.env.LINK_SIGNING_SECRET?.trim() ?? "";
  return secret.length >= MIN_SECRET ? secret : null;
}

const sign = (payload: string, secret: string) => createHmac("sha256", secret).update(`go:v1:${payload}`).digest();

export function linkToken(claim: LinkClaim, secret: string, now = Date.now()): string {
  const body = claim.act === "answer" ? { ...claim, title: claim.title.slice(0, TITLE_CHARS) } : claim;
  const payload = Buffer.from(JSON.stringify({ ...body, exp: Math.floor(now / 1000) + VALID_DAYS * 86_400 })).toString("base64url");
  return `${payload}.${sign(payload, secret).toString("base64url")}`;
}

/** What a token allows, or null when it is not ours, was changed, or has run out. */
export function readLinkToken(token: string, secret: string, now = Date.now()): LinkClaim | null {
  const [payload, signature, ...rest] = token.split(".");
  if (!payload || !signature || rest.length || token.length > 4000) return null;
  const given = Buffer.from(signature, "base64url");
  const expected = sign(payload, secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const claim = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as LinkClaim & { exp: number };
    if (typeof claim.exp !== "number" || claim.exp * 1000 < now) return null;
    if (claim.act === "open" && !webAddress(claim.href)) return null;
    if (claim.act === "calculate") return { ...claim, start: calculatorStart(claim.start) };
    return claim;
  } catch {
    return null;
  }
}
