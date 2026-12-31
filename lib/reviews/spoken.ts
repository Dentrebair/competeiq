import { readAds, type Ad } from "@/lib/ads/library";

/** What a store says out loud at the start of its video ads. */
export type SpokenLine = {
  line: string;
  /** The ad in Meta's own library. */
  url: string;
  started: string | null;
};

/** About what is said in the first three to five seconds. */
const OPENING_WORDS = 18;
const MIN_WORDS = 3;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The library's own number for a Facebook page. Only an exact match on the page the store
 * links to counts: a search by name also finds namesakes, and quoting the wrong company
 * would be worse than quoting nobody.
 */
export function pageIdOf(found: unknown, page: string): string | null {
  const url = new URL(page);
  const last = url.pathname.split("/").filter(Boolean).at(-1) ?? "";
  const alias = last.toLowerCase();
  const number = url.searchParams.get("id") ?? /(?:^|-)(\d{6,})$/.exec(last)?.[1] ?? null;
  const results = isRecord(found) && Array.isArray(found.searchResults) ? found.searchResults.filter(isRecord) : [];
  const match = results.find(
    (result) => result.page_is_deleted !== true && (String(result.page_id) === number || (typeof result.page_alias === "string" && result.page_alias !== "" && result.page_alias.toLowerCase() === alias)),
  );
  const id = match ? String(match.page_id) : "";
  return /^\d{5,}$/.test(id) ? id : null;
}

/** Longest running first: a store keeps paying for the ones it believes in. One of each wording. */
export function longestRunning(reply: unknown, max: number): Ad[] {
  const rows = isRecord(reply) && Array.isArray(reply.results) ? reply.results : [];
  const byText = new Map<string, Ad>();
  for (const ad of readAds(rows).sort((a, b) => (a.started ?? "9999").localeCompare(b.started ?? "9999"))) {
    const key = ad.text || ad.id;
    if (!byText.has(key)) byText.set(key, ad);
  }
  return [...byText.values()].slice(0, max);
}

/** The opening of a transcript, or null when there is next to nothing in it. */
export function openingOf(transcript: unknown): string | null {
  if (typeof transcript !== "string") return null;
  const said = transcript
    .replace(/^WEBVTT.*$/gm, " ")
    .replace(/^.*-->.*$/gm, " ")
    .replace(/\[[^\]]*\]|♪/g, " ")
    .replace(/[<>"“”]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const words = said.split(" ").filter(Boolean);
  if (words.length < MIN_WORDS) return null;
  const opening = words.slice(0, OPENING_WORDS).join(" ");
  // To the end of the last whole sentence, when there is one that says something.
  const sentence = /^.*[.!?](?=\s|$)/.exec(opening)?.[0];
  if (sentence && sentence.split(" ").length >= MIN_WORDS) return sentence;
  return words.length > OPENING_WORDS ? `${opening}…` : opening;
}

export function spokenLine(reply: unknown, ad: Pick<Ad, "id" | "url" | "started">): SpokenLine | null {
  const data = isRecord(reply) && isRecord(reply.data) ? reply.data : {};
  // The answer has to be about the ad we asked for.
  if (data.ad_id !== undefined && String(data.ad_id) !== ad.id) return null;
  const line = openingOf(data.transcript);
  return line ? { line, url: ad.url, started: ad.started } : null;
}
