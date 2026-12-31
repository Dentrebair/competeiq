import type { AdFacts, AlertEvent, NoAdsReason } from "@/lib/alert-events";

import type { Ad } from "./library";

/**
 * Whether a competitor is advertising the thing that changed. Plain code, no model.
 *
 * The answer is one of three, and "we could not tell" is never reported as "no ads":
 * a lookup that failed, stopped early or came back empty proves nothing (PRD v2.2, 7.4).
 */

/** What one look at the library gave us. */
export type AdLook =
  | {
      ok: true;
      ads: Ad[];
      /** Read to the end of what the library has. */
      complete: boolean;
      /** Found by searching for the store's address, not on their own page, so some may be missing. */
      searched?: boolean;
    }
  | { ok: false; reason: NoAdsReason };

export type LinkTarget = { kind: "product" | "collection"; handle: string } | { kind: "home" | "other" };

/** Facebook wraps some links in its own redirect, with the real one inside. */
function unwrap(link: string): URL | null {
  try {
    const url = new URL(link);
    const inner = /(?:^|\.)facebook\.com$/i.test(url.hostname) ? url.searchParams.get("u") : null;
    return inner ? new URL(inner) : url;
  } catch {
    return null;
  }
}

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** Where on the competitor's site a link goes, whatever tracking is on it. Null when it goes elsewhere. */
export function linkTarget(link: string, hosts: string[]): LinkTarget | null {
  const url = unwrap(link);
  if (!url) return null;
  const host = bare(url.hostname);
  if (!hosts.some((own) => host === bare(own) || host.endsWith(`.${bare(own)}`))) return null;

  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {
    // Kept as it is. A badly encoded address can still match.
  }
  path = path.toLowerCase().replace(/\/+$/, "");
  // A product inside a collection, or under a language, is still that product.
  const product = path.match(/\/products\/([^/]+)/);
  if (product) return { kind: "product", handle: product[1] };
  const collection = path.match(/\/collections\/([^/]+)/);
  if (collection) return { kind: "collection", handle: collection[1] };
  return { kind: /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?$/.test(path) ? "home" : "other" };
}

const OFFER =
  /\d\s?%\s*(?:off|discount)|\b(?:sale|clearance|discount(?:s|ed)?|markdowns?|promo(?:tion)?|coupon|deals?)\b|\bsave\s+(?:up to\s+)?[$£€₹]?\d|[$£€₹]\s?\d[\d.,]*\s+off\b|\b(?:use|with)\s+code\b|\bbuy\s+(?:one|two|\d)[^.]{0,20}\bget\b/i;

/** What the alert is about: the products by their address, and whether an offer on them counts too. */
export type AdSubject = { event: AlertEvent; handles: string[] };

function matches(ad: Ad, { event, handles }: AdSubject, hosts: string[]): boolean {
  const targets = ad.links.map((link) => linkTarget(link, hosts)).filter((target) => target !== null);
  if (targets.some((target) => target.kind === "product" && handles.includes(target.handle))) return true;
  // A sale is also backed by an ad for the offer itself, wherever on their site it lands,
  // unless it is about some other product.
  return event === "promotion" && targets.some((target) => target.kind !== "product") && OFFER.test(ad.text);
}

/** The ads that push what changed. */
export function backingAds(subject: AdSubject, look: AdLook, hosts: string[]): Ad[] {
  if (!look.ok) return [];
  const own = { ...subject, handles: subject.handles.map((handle) => handle.toLowerCase()) };
  return look.ads.filter((ad) => matches(ad, own, hosts));
}

const MAX_HOOKS = 3;

/** What the ads say about one change. */
export function adFacts(subject: AdSubject, look: AdLook, hosts: string[]): AdFacts {
  if (!look.ok) return { status: "unavailable", reason: look.reason };
  const backing = backingAds(subject, look, hosts);

  if (backing.length === 0) {
    if (look.searched) return { status: "unavailable", reason: "no_page" };
    // Nothing at all may mean no ads, or a page the scraper could not open. Until a real run
    // shows which, it is not an answer.
    if (look.ads.length === 0) return { status: "unavailable", reason: "empty" };
    if (!look.complete) return { status: "unavailable", reason: "too_many" };
    if (look.ads.some((ad) => ad.catalogue)) return { status: "unavailable", reason: "catalogue" };
    return { status: "none" };
  }

  const oldest = backing.filter((ad) => ad.started).sort((a, b) => a.started!.localeCompare(b.started!))[0];
  const hooks = [...new Set(backing.map((ad) => ad.hook).filter((hook) => hook !== null))].slice(0, MAX_HOOKS);
  return {
    status: "found",
    count: backing.length,
    ...(look.complete ? {} : { at_least: true }),
    ...(hooks.length ? { hooks } : {}),
    ...(oldest ? { since: oldest.started! } : {}),
    url: (oldest ?? backing[0]).url,
    // Only a product that is gone or fully sold out is a dead end for the people they pay to send.
    ...(subject.event === "sold_out" ? { dead_end: "sold_out" as const } : {}),
    ...(subject.event === "removal" ? { dead_end: "missing" as const } : {}),
  };
}

const PUSHED_PROMO_PCT = 15;

/**
 * How much an alert matters once the ads are known. Money behind a real discount makes it
 * more urgent; a sale nobody is advertising is less so. Two competitors discounting the same
 * thing stays urgent either way, and not knowing changes nothing.
 */
export function severityWithAds<S extends "high" | "medium" | "low">(
  change: { event: AlertEvent; severity: S; delta_pct: number | null; facts: { also_discounting?: string[] } },
  ads: AdFacts,
): S | "high" | "medium" {
  if (change.event !== "promotion") return change.severity;
  const deep = Math.abs(change.delta_pct ?? 0) >= PUSHED_PROMO_PCT;
  if (ads.status === "found") return deep ? "high" : change.severity === "low" ? "medium" : change.severity;
  if (ads.status === "none" && change.severity === "high" && !change.facts.also_discounting?.length) return "medium";
  return change.severity;
}
