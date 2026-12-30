/**
 * Reading Meta's Ad Library: which page to look up, and what one scraped ad says.
 *
 * Both scrapers the PRD names wrap the same library, one with camelCase fields and one with
 * snake_case, so either can be used without touching anything else. The camelCase one was
 * checked on a paid run of ours (30 ads, 2026-12-30), the other only against its published
 * sample. An ad that cannot be read is skipped, and a check that read none says it does not know.
 */

export type Ad = {
  id: string;
  /** Every piece of text on it, for spotting an offer. */
  text: string;
  /** Its opening line, or null when it is only a placeholder. */
  hook: string | null;
  /** Where it sends people. */
  links: string[];
  started: string | null;
  /** Filled in from a product feed when shown, so what it advertises cannot be told. */
  catalogue: boolean;
  /** The ad in Meta's own library. */
  url: string;
};

const HOOK_CHARS = 120;
const TEXT_CHARS = 1500;

const PLACEHOLDER = /\{\{[^}]*\}\}/;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const words = (value: unknown): string => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
/** `body` is a string in one scraper and `{ text }` in the other. */
const body = (value: unknown): string => words(isRecord(value) ? value.text : value);

function day(...values: unknown[]): string | null {
  for (const value of values) {
    // Seconds in one field, a written date in the other.
    const at = typeof value === "number" ? value * 1000 : typeof value === "string" && value ? Date.parse(value) : NaN;
    if (Number.isFinite(at)) return new Date(at).toISOString().slice(0, 10);
  }
  return null;
}

function hookOf(text: string): string | null {
  if (!text || PLACEHOLDER.test(text)) return null;
  // Long enough to say something: a real ad opened with "Rich chocolate."
  const sentence = text.match(/^.{24,}?[.!?](?=\s|$)/)?.[0] ?? text;
  if (sentence.length <= HOOK_CHARS) return sentence;
  const cut = sentence.slice(0, HOOK_CHARS);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 40)).trim()}…`;
}

/** One dataset row, or null when it is not an ad: scrapers report a failed lookup as a row too. */
export function readAd(row: unknown): Ad | null {
  if (!isRecord(row)) return null;
  const id = row.adArchiveId ?? row.adArchiveID ?? row.ad_archive_id;
  if ((typeof id !== "string" && typeof id !== "number") || !/^\d{5,}$/.test(String(id))) return null;
  // Asked for active ads only. Checked anyway, since "is running now" is the whole claim.
  if (row.isActive === false || row.is_active === false) return null;

  const snapshot = isRecord(row.snapshot) ? row.snapshot : {};
  const cards = (Array.isArray(snapshot.cards) ? snapshot.cards : []).filter(isRecord);
  const main = body(snapshot.body);
  const texts = [
    main,
    words(snapshot.title),
    words(snapshot.linkDescription ?? snapshot.link_description),
    ...cards.flatMap((card) => [body(card.body), words(card.title)]),
  ].filter(Boolean);
  const links = [snapshot, ...cards].map((part) => words(part.linkUrl ?? part.link_url)).filter((link) => /^https?:\/\//i.test(link));

  return {
    id: String(id),
    text: [...new Set(texts)].join(" ").slice(0, TEXT_CHARS),
    hook: texts.map(hookOf).find(Boolean) ?? null,
    links: [...new Set(links)],
    started: day(row.startDate, row.start_date, row.startDateFormatted, row.start_date_formatted),
    catalogue: texts.some((text) => PLACEHOLDER.test(text)),
    url: `https://www.facebook.com/ads/library/?id=${id}`,
  };
}

/** The ads in a dataset, each once. */
export function readAds(rows: unknown[]): Ad[] {
  const ads = new Map<string, Ad>();
  for (const row of rows) {
    const ad = readAd(row);
    if (ad && !ads.has(ad.id)) ads.set(ad.id, ad);
  }
  return [...ads.values()];
}

/** The first part of an address that is Facebook's own, not somebody's page. */
const NOT_A_PAGE =
  /^(?:sharer|share|dialog|plugins|tr|ads|login|groups|events|watch|photo|photos|hashtag|help|policies|policy|privacy|legal|marketplace|business|gaming|reel|reels|stories|story\.php|permalink\.php|v\d.*|l\.php|\d+\/posts)$/i;

/**
 * A Facebook page's address, tidied, or null when it is not one. Takes what people paste:
 * a phone link, one with tracking on the end, or no "https://".
 */
export function facebookPage(input: string): string | null {
  const typed = input.trim();
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    return null;
  }
  if (!/^(?:[a-z-]+\.)?(?:facebook|fb)\.com$/i.test(url.hostname)) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length === 0 || NOT_A_PAGE.test(parts[0])) return null;
  if (parts[0] === "profile.php") {
    const id = url.searchParams.get("id");
    return id && /^\d+$/.test(id) ? `https://www.facebook.com/profile.php?id=${id}` : null;
  }
  // "/pages/Name/123" and "/p/Name-123" need the rest. For everything else the name is enough.
  const path = (parts[0] === "pages" ? parts.slice(0, 3) : parts[0] === "p" ? parts.slice(0, 2) : parts.slice(0, 1)).join("/");
  return /^[A-Za-z0-9._%/-]{2,150}$/.test(path) ? `https://www.facebook.com/${path}` : null;
}

/** The Facebook page a store links to on its own home page, which most do in the footer. */
export function facebookPageIn(html: string): string | null {
  const seen = new Map<string, number>();
  for (const [link] of html.matchAll(/https?:(?:\\?\/){2}(?:[a-z-]+\.)?(?:facebook|fb)\.com[^"'\s<>)]*/gi)) {
    const page = facebookPage(link.replace(/\\\//g, "/").replace(/&amp;/g, "&"));
    if (page) seen.set(page, (seen.get(page) ?? 0) + 1);
  }
  return [...seen].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

/** A search of the library, for a competitor whose page is not known. */
export const librarySearch = (domain: string): string =>
  `https://www.facebook.com/ads/library/?${new URLSearchParams({
    active_status: "active", ad_type: "all", country: "ALL", media_type: "all", search_type: "keyword_unordered", q: domain,
  })}`;
