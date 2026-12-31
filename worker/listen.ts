import { facebookPageIn } from "@/lib/ads/library";
import { politeGet } from "@/lib/polite-get";
import { SOCIAL } from "@/lib/quotas";
import { longestRunning, pageIdOf, spokenLine, type SpokenLine } from "@/lib/reviews/spoken";
import { peopleIn, redditVoices, type Voice } from "@/lib/reviews/voices";

import { log } from "./log";
import type { SocialReader } from "./scrape-creators";

/** What is said about a competitor, and what it says out loud itself. Both may come back empty. */

export interface Heard {
  name: string;
  url: string;
  facebookPage: string | null;
}

const rowsIn = (reply: unknown, list: string): unknown[] => {
  const rows: unknown = Object(reply)[list];
  return Array.isArray(rows) ? rows : [];
};

/** People naming the store on Reddit: in comments, and in the most discussed posts of the year. Null when Reddit could not be read, which is not the same as nobody. */
export async function askReddit({ name, url }: Heard, reader: SocialReader, now: Date = new Date()): Promise<Voice[] | null> {
  const comments = await reader.read("/v1/reddit/search", { query: name, filter: "comments", sort: "relevance" });
  const posts = await reader.read("/v1/reddit/search", { query: name, filter: "posts", sort: "comment_count", timeframe: "year" });
  if (comments === null && posts === null) return null;
  const voices = redditVoices([comments, posts], { name, host: new URL(url).hostname }, now);
  const found = [rowsIn(comments, "comments"), rowsIn(posts, "posts")];
  log("social_reddit_read", {
    comments: found[0].length, posts: found[1].length, about_them: voices.length, people: peopleIn(voices),
    // The names of the fields that came back, never what is in them, to see why nothing could be read.
    ...(voices.length === 0 && found[0].length > 0 ? { fields: Object.keys(Object(found[0][0])).slice(0, 25) } : {}),
  });
  return voices;
}

/** How their longest-running video ads open. Only from the Facebook page the store itself links to. */
export async function hearTheirAds({ name, url, facebookPage }: Heard, reader: SocialReader): Promise<SpokenLine[]> {
  const page = facebookPage ?? facebookPageIn((await politeGet(url).catch(() => null))?.body ?? "");
  const pageId = page ? pageIdOf(await reader.read("/v1/facebook/adLibrary/search/companies", { query: name }), page) : null;
  if (!pageId) {
    log("social_ads_skipped", { reason: page ? "page_not_matched" : "no_page" });
    return [];
  }
  const ads = longestRunning(await reader.read("/v1/facebook/adLibrary/company/ads", { pageId, status: "ACTIVE", media_type: "VIDEO", trim: "true" }), SOCIAL.maxVideos);
  const lines: SpokenLine[] = [];
  for (const ad of ads) {
    const line = spokenLine(await reader.read("/v1/facebook/adLibrary/ad/transcript", { id: ad.id, cache_max_age: SOCIAL.cache }), ad);
    if (line && !lines.some((other) => other.line === line.line)) lines.push(line);
  }
  log("social_ads_heard", { videos: ads.length, lines: lines.length });
  return lines;
}
