// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/app/actions/review-briefs", () => ({ requestReviewBrief: vi.fn() }));
vi.mock("@/lib/supabase/client", () => {
  const channel = { on: () => channel, subscribe: () => channel };
  return { createClient: () => ({ channel: () => channel, removeChannel: vi.fn() }) };
});

import { ReviewBriefs } from "@/components/reports/review-briefs";
import type { ReviewBrief, ReviewTheme } from "@/lib/reviews/brief";
import type { ReviewBriefRow } from "@/lib/types/database";

const NOW = Date.parse("2026-12-31T00:00:00Z");
const theme = (over: Partial<ReviewTheme> = {}): ReviewTheme => ({
  title: "Bags arrive torn", people: 3, sources: { reviews: 1, reddit: 2 },
  promise: { line: "Fresh to your door.", url: "https://www.facebook.com/ads/library/?id=1", started: null },
  quotes: [{ text: "beans all over the box", source: "reddit", link: "https://www.reddit.com/r/Coffee/comments/1/" }],
  script: "Here is how we pack.", headline: "Sealed tight", faq: "What if it arrives torn? [your policy]", ...over,
});
const show = (over: Partial<ReviewBrief> = {}, row: Partial<ReviewBriefRow> = {}) => {
  const brief: ReviewBrief = { reviews_read: 9, reddit_read: 12, oldest: "2026-11-02", newest: "2026-12-30", themes: [theme()], hooks: [], ...over };
  const saved = { id: "r1", brand_id: "b1", competitor_id: "c1", status: "ready", brief, error: null, run_id: null, requested_at: "2026-12-30T00:00:00Z", generated_at: "2026-12-30T00:00:00Z", ...row } as ReviewBriefRow;
  render(createElement(ReviewBriefs, { competitors: [{ id: "c1", name: "Rival" }], briefs: [saved], now: NOW }));
  return document.body.textContent ?? "";
};
const links = () => [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));

afterEach(cleanup);

describe("the real talk brief", () => {
  it("shows the promise, the complaint, where each was said, and words to use", () => {
    const text = show();
    for (const part of ["Their ad says", "Fresh to your door.", "Buyers say", "beans all over the box", "Here is how we pack.", "2 people on Reddit and 1 unhappy review"]) expect(text).toContain(part);
    expect(links()).toEqual(["https://www.facebook.com/ads/library/?id=1", "https://www.reddit.com/r/Coffee/comments/1/"]);
  });

  it("always says how many people it rests on and that unhappy buyers write more", () => {
    const text = show();
    expect(text).toContain("Based on 12 people on Reddit and 9 unhappy reviews");
    expect(text).toContain("Unhappy buyers write more often than happy ones");
    cleanup();
    expect(show({ reddit_read: 0, reviews_read: 1 })).toContain("Based on 1 unhappy review from");
  });

  it("opens the first complaint only", () => {
    show({ themes: [theme(), theme({ title: "Tastes burnt" })] });
    expect([...document.querySelectorAll("li details, div > details")].filter((fold) => (fold as HTMLDetailsElement).open)).toHaveLength(1);
  });

  it("says so when no ad was heard or no wording passed, instead of leaving a gap", () => {
    const text = show({ themes: [theme({ promise: null, script: null, headline: null, faq: null })], hooks: ["Bold coffee, gentle price"] });
    expect(text).not.toContain("Their ad says");
    expect(text).toContain("made a claim we could not back up");
    expect(text).toContain("Bold coffee, gentle price");
  });

  it("shows why the last one failed", () => {
    expect(show({}, { status: "failed", brief: null, error: "Reddit couldn't be read this time." })).toContain("Reddit couldn't be read this time.");
  });
});
