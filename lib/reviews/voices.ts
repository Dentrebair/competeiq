import type { Review } from "./brief";

/**
 * What buyers say about a store in public, from its own reviews and from Reddit.
 *
 * Only what somebody wrote is kept. Who wrote it is used once, to count each person once, and
 * never stored or shown. Field names for Reddit are from ScrapeCreators' published contract.
 */
export type Voice = {
  source: "review" | "reddit";
  /** Never leaves this process. */
  person: string;
  text: string;
  date: string | null;
  /** The product reviewed, or the thread it was said in. */
  about: string | null;
  /** 1 to 3, for a review. */
  rating: number | null;
  /** Where to read it in full. Reviews have no address of their own. */
  link: string | null;
};

const VOICE_CHARS = 600;
const MIN_CHARS = 25;
/** Older than this is about a store that may have changed. */
const REDDIT_DAYS = 730;
const DAY_MS = 86_400_000;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const string = (value: unknown): string => (typeof value === "string" ? value : "");
const words = (text: string) => text.replace(/\s+/g, " ").trim();

export const reviewVoices = (reviews: Review[]): Voice[] =>
  reviews.map(({ id, text, date, product, rating }) => ({ source: "review", person: `review:${id}`, text, date, about: product, rating, link: null }));

/** Reddit text as the person wrote it: without lines they quoted from somebody else, links or markup. */
const plain = (markdown: string): string =>
  words(
    markdown
      .replace(/&gt;/g, ">")
      .replace(/&lt;/g, "<")
      .replace(/&#x200B;|&nbsp;/gi, " ")
      .replace(/&amp;/g, "&")
      .split("\n")
      .filter((line) => !line.trimStart().startsWith(">"))
      .join("\n")
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, " ")
      .replace(/[*_`~#]+/g, ""),
  );

const spoken = (text: string) =>
  ` ${text.toLowerCase().normalize("NFKD").replace(/['’.]/g, "").replace(/[^a-z0-9]+/g, " ").trim()} `;

/**
 * Whether a text is about this store. Its full name or web name settles it. Part of a longer
 * name ("Death Wish") only counts beside another word of it ("coffee"), or every "good boy"
 * would be about Good Boy Supply.
 */
export function mentions(store: { name: string; host: string }, text: string, setting: string): boolean {
  const said = spoken(text);
  const around = spoken(`${text} ${setting}`);
  const name = spoken(store.name).trim();
  if (name && said.includes(` ${name} `)) return true;
  const label = spoken(store.host.replace(/^www\./, "").split(".")[0]).trim();
  if (label.length >= 5 && said.includes(` ${label} `)) return true;
  const parts = name.split(" ");
  if (parts.length < 3 || !said.includes(` ${parts.slice(0, 2).join(" ")} `)) return false;
  return parts.slice(2).some((part) => part.length >= 3 && around.includes(part));
}

function dayOf(...values: unknown[]): string | null {
  for (const value of values) {
    const at = typeof value === "number" ? value * 1000 : typeof value === "string" && value ? Date.parse(value) : NaN;
    if (Number.isFinite(at)) return new Date(at).toISOString().slice(0, 10);
  }
  return null;
}

const redditLink = (...values: unknown[]): string | null => {
  for (const value of values.map(string)) {
    const link = value.startsWith("/r/") ? `https://www.reddit.com${value}` : value;
    if (/^https:\/\/(?:www\.)?reddit\.com\/r\/[\w/%.-]+$/i.test(link)) return link;
  }
  return null;
};

/** Posts and comments that name the store, newest wording only, each person's words apart. */
export function redditVoices(replies: unknown[], store: { name: string; host: string }, now: Date): Voice[] {
  const oldest = new Date(now.getTime() - REDDIT_DAYS * DAY_MS).toISOString().slice(0, 10);
  const voices = new Map<string, Voice>();
  for (const reply of replies) {
    if (!isRecord(reply)) continue;
    const comments = (Array.isArray(reply.comments) ? reply.comments : []).filter(isRecord).map((row) => ({ row, title: string(isRecord(row.post) ? row.post.title : ""), body: string(row.body) }));
    const posts = (Array.isArray(reply.posts) ? reply.posts : []).filter(isRecord).map((row) => ({ row, title: string(row.title), body: `${string(row.title)}. ${string(row.selftext)}` }));
    for (const { row, title, body } of [...comments, ...posts]) {
      const text = plain(body).slice(0, VOICE_CHARS);
      const author = string(row.author);
      const group = string(isRecord(row.subreddit) ? row.subreddit.name : row.subreddit);
      const date = dayOf(row.created_at_iso, row.created_at, row.created_utc);
      if (text.length < MIN_CHARS || /^\[(?:deleted|removed)\]/.test(text) || /^automoderator$/i.test(author)) continue;
      if (row.over_18 === true || row.nsfw === true || !date || date < oldest) continue;
      if (!mentions(store, text, `${title} ${group}`)) continue;
      const id = string(row.id) || text;
      const person = author && !author.startsWith("[") ? `reddit:${author.toLowerCase()}` : `reddit:${id}`;
      const thread = words([group ? `r/${group}` : "", words(title)].filter(Boolean).join(", ")).slice(0, 120);
      if (!voices.has(id)) voices.set(id, { source: "reddit", person, text, date, about: thread || null, rating: null, link: redditLink(row.url, row.permalink) });
    }
  }
  return [...voices.values()];
}

/** People, not posts: one person saying it five times is one person. */
export const peopleIn = (voices: Voice[]): number => new Set(voices.map(({ person }) => person)).size;
