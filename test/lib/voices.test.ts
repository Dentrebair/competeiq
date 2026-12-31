import { describe, expect, it } from "vitest";

import { longestRunning, openingOf, pageIdOf, spokenLine } from "@/lib/reviews/spoken";
import { mentions, peopleIn, redditVoices } from "@/lib/reviews/voices";

// The shapes in ScrapeCreators' own documentation (read 2026-12-31).
const NOW = new Date("2026-12-31T00:00:00Z");
const store = { name: "Death Wish Coffee", host: "www.deathwishcoffee.com" };
const comment = (over: object = {}) => ({
  id: "c1", post_id: "t3_1", author: "bean_fan", body: "Death Wish Coffee just tastes burnt to me.", votes: 4,
  url: "https://www.reddit.com/r/Coffee/comments/1abc/thread/c1/", created_at_iso: "2026-11-02T08:00:00.000Z", post: { title: "Strong coffee?", url: "" }, subreddit: { name: "Coffee" }, ...over,
});
const post = (over: object = {}) => ({
  id: "p1", author: "sleepy", title: "Death Wish Coffee subscription", selftext: "Took me **three emails** to [cancel](https://x.example/y).", subreddit: "Coffee",
  score: 40, num_comments: 90, url: "https://www.reddit.com/r/Coffee/comments/2abc/sub/", created_utc: 1_790_000_000, ...over,
});
const heard = (comments: unknown[], posts: unknown[] = []) => redditVoices([{ success: true, comments }, { success: true, posts }], store, NOW);

describe("what people say on Reddit", () => {
  it("is read from comments and posts, without markup or links", () => {
    const voices = heard([comment()], [post()]);
    expect(voices.map(({ text }) => text)).toEqual(["Death Wish Coffee just tastes burnt to me.", "Death Wish Coffee subscription. Took me three emails to cancel."]);
    expect(voices[0]).toMatchObject({ source: "reddit", about: "r/Coffee, Strong coffee?", date: "2026-11-02", rating: null, link: "https://www.reddit.com/r/Coffee/comments/1abc/thread/c1/" });
  });

  it("counts one person once, and somebody whose name is gone by what they wrote", () => {
    expect(peopleIn(heard([comment(), comment({ id: "c2" }), comment({ id: "c3", author: "[deleted]" }), comment({ id: "c4", author: null })]))).toBe(3);
  });

  it.each([
    ["is about something else", { body: "Any dark roast tastes burnt to me, honestly." }],
    ["was removed", { body: "[removed]" }],
    ["is a bot's", { author: "AutoModerator" }],
    ["is adult", { over_18: true }],
    ["is over two years old", { created_at_iso: "2023-01-01T00:00:00Z" }],
    ["has no date", { created_at_iso: null }],
    ["only quotes somebody else", { body: "> Death Wish Coffee just tastes burnt to me.\n\nI see." }],
  ])("leaves out one that %s", (_why, over) => expect(heard([comment(over)])).toEqual([]));

  it("never links anywhere but Reddit", () => {
    for (const url of ["javascript:alert(1)", "https://reddit.com.evil.example/r/x", "https://evil.example/r/Coffee", "http://www.reddit.com/r/Coffee"]) expect(heard([comment({ url })])[0].link).toBeNull();
    expect(heard([comment({ url: "/r/Coffee/comments/1abc/" })])[0].link).toBe("https://www.reddit.com/r/Coffee/comments/1abc/");
  });

  it("survives an answer of any shape", () => {
    for (const reply of [null, "x", {}, { comments: "x" }, { comments: [null, 3, {}], posts: [{}] }]) expect(redditVoices([reply], store, NOW)).toEqual([]);
  });

  it.each([
    [store, "deathwishcoffee is too strong", "", true],
    [store, "Death Wish is too strong", "r/Coffee", true],
    [store, "He has a death wish on that bike", "r/motorcycles", false],
    [{ name: "Dr. Tim's Pet Food Company", host: "drtims.com" }, "My dog hated Dr Tims, sadly", "Which pet food?", true],
    [{ name: "Glow", host: "glow.com" }, "It gives a nice glowing finish", "", false],
  ])("knows whether %o is meant in %s", (who, text, setting, expected) => expect(mentions(who, text, setting)).toBe(expected));
});

describe("finding their ads", () => {
  const found = { searchResults: [{ page_id: "999999", name: "Death Wish Coffee Fans", page_alias: "dwcfans" }, { page_id: "123456789", name: "Death Wish Coffee Co.", page_alias: "DeathWishCoffee" }] };
  it("takes only the page the store links to, never a namesake", () => {
    expect(pageIdOf(found, "https://www.facebook.com/deathwishcoffee")).toBe("123456789");
    expect(pageIdOf(found, "https://www.facebook.com/Some-Name-123456789/")).toBe("123456789");
    expect(pageIdOf(found, "https://www.facebook.com/profile.php?id=123456789")).toBe("123456789");
    expect(pageIdOf(found, "https://www.facebook.com/somebodyelse")).toBeNull();
    expect(pageIdOf({ searchResults: [{ ...found.searchResults[1], page_is_deleted: true }] }, "https://www.facebook.com/deathwishcoffee")).toBeNull();
    for (const reply of [null, {}, { searchResults: [{}] }]) expect(pageIdOf(reply, "https://www.facebook.com/deathwishcoffee")).toBeNull();
  });

  it("keeps the longest running, and one of each wording", () => {
    const ad = (id: string, start: number, text: string) => ({ ad_archive_id: id, is_active: true, start_date: start, snapshot: { body: { text }, link_url: "https://deathwishcoffee.com/" } });
    const ads = longestRunning({ results: [ad("100003", 1_790_000_000, "New"), ad("100001", 1_760_000_000, "Old"), ad("100002", 1_770_000_000, "Old"), ad("100004", 1_780_000_000, "Middle")] }, 2);
    expect(ads.map(({ id }) => id)).toEqual(["100001", "100004"]);
    expect(longestRunning(null, 3)).toEqual([]);
  });

  it("keeps what is said first, to the end of a sentence", () => {
    expect(openingOf("Finally, coffee that wakes you up. No sugar crash. And then a lot more is said about beans and roasting and so on.")).toBe("Finally, coffee that wakes you up. No sugar crash.");
    expect(openingOf("WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n[Music] Tired of weak coffee?\n")).toBe("Tired of weak coffee?");
    expect(openingOf(Array.from({ length: 30 }, () => "word").join(" "))).toMatch(/^(?:word ){17}word…$/);
    for (const nothing of [null, "", "[Music]", "Oh yeah", 3]) expect(openingOf(nothing)).toBeNull();
  });

  it("does not take an answer about another ad", () => {
    const ad = { id: "1", url: "https://www.facebook.com/ads/library/?id=1", started: "2026-10-01" };
    const reply = (ad_id: string, transcript: string | null) => ({ data: { ad_id, transcript, transcript_available: transcript !== null } });
    expect(spokenLine(reply("1", "Tired of weak coffee?"), ad)).toEqual({ line: "Tired of weak coffee?", url: ad.url, started: ad.started });
    expect(spokenLine(reply("2", "Tired of weak coffee?"), ad)).toBeNull();
    expect(spokenLine(reply("1", null), ad)).toBeNull();
    expect(spokenLine(null, ad)).toBeNull();
  });
});
