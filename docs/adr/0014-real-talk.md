---
status: accepted, partly replaced by ADR-0015 (AI writes only when asked)
---

# What a rival promises out loud, beside what its buyers say

PRD v2.3 asks for a "Real Talk" counter-script: a competitor's spoken ad openings against unfiltered complaints, with words an owner can use. It is built as a larger review brief (ADR-0012), not as a second feature: the same job, table, monthly limit and place on Reports. No migration is needed, because `review_briefs.brief` is JSON.

- **Reddit first, their own reviews when it is quiet.** With fewer than five people on Reddit, or nothing there they agree on, the 1 to 3 star reviews are read as before. "Reddit couldn't be read" is never told as "nobody talks about them".
- **Only text that names the store counts** (`mentions()` in `lib/reviews/voices.ts`). Part of a longer name counts only beside another word of it, or "death wish" would bring in motorcycles.
- **People are counted, not posts.** Who wrote something is used once, for that, and is never stored, shown or given to the model.
- **A spoken line is copied from the ad, never retold by the model.** The model only points at a line by number. The ads must belong to the Facebook page the store itself links to. If that cannot be matched there is no spoken line, and the openings from our own ad checks are listed instead.
- **Three pieces of wording, each checked by itself.** A video opening, a headline and an answer for a product page go through the checks every draft goes through, and any that names the competitor, cuts a price the owner will not cut, or claims something unproven is left out.
- **It is optional and capped.** Without `SCRAPECREATORS_API_KEY` a brief works as it did. With it, one brief stops at 10 credits (about 2 cents) and 150 seconds. Long transcripts, at 10 credits a minute, are never asked for.

## Different from the PRD, on purpose

- **Meta's video ads only.** TikTok and Google ads would triple the calls, and which account belongs to a store cannot be checked the way a Facebook page can.
- **No separate table or tab.** The PRD's `creative_intel_digests` would repeat `review_briefs`.
- **It keeps the existing order.** The PRD holds this until 5 to 10 brands have used the alerts for two weeks. The code is ready, and stays off until a brand's `max_review_briefs_per_month` is raised.

## Consequences

- Written from ScrapeCreators' public documentation, read on 31 December 2026, and never run with a key. The answer to a Reddit comment search is not shown there, so its fields follow a similar documented example. If none can be read, the worker logs the field names it got (`social_reddit_read`).
- Reddit leans towards people with something to complain about. Every brief says how many people it rests on and that it shows what goes wrong, not how often.
