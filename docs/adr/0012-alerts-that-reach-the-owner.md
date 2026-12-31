---
status: accepted, partly replaced by ADR-0015 (AI writes only when asked)
---

# Alerts go to the owner, with proof, and we ask once how they went

PRD v2.2 puts one thing first: a short alert an owner trusts and can act on in about 15 minutes, sent to where they already are. `supabase/37-ads-delivery-reviews.sql` and the code around it add that, plus the PRD's second phase, which stays off until the first has proved itself.

- **Proof is gathered before sending, and never holds an alert back.** A sold-out product's page is opened first, and an alert it contradicts is not raised. A new sale or a sell-out is then looked up in Meta's public Ad Library. If any of that fails, runs out of credit or cannot answer, the alert still goes out and says "ads not checked". That is never shown as "no ads".
- **"No ads found" is only said when we really looked.** It needs the competitor's own Facebook page and a complete read. A page we had to guess, a list cut short, an empty reply or ads that point at a whole catalogue all count as "not checked".
- **Paid lookups are claimed in the database.** `claim_ad_check()` and `request_review_brief()` lock the brand's row, count the month from `usage_log` and hand out one lookup. Apify also stops each run at a fixed amount (`lib/quotas.ts`).
- **One message for each check, not each alert.** `deliveries` has a unique key for each alert and place, taken before sending. If the answer is lost we do not send again: an owner would rather miss a message than get it twice.
- **Links work without a login, for one thing each.** A link carries a signed claim (`lib/notify/links.ts`): open this address, or give this answer, for this alert, for 30 days. It sits after a `#`, so it is in no log, and the page at `/go` asks for it to be carried out, so a mail scanner opening links changes nothing.
- **Interest is what they did, never what they opened.** There is no tracking pixel. Copying a draft, opening a rival's page or answering counts. A day later they are asked once how it went, and a week after acting whether it worked. "No time yet" is kept apart from "not relevant" and never teaches the drafts that an idea was bad.
- **A Slack address can be saved but not read back.** Whoever has it can post in the owner's channel. Emails go only to the address of a login of that brand, so the app cannot be used to mail strangers.
- **What customers wrote is data, not instructions.** Reviews are given to the model as untrusted text. Every quote and count in a review brief is checked against the reviews in code, and an angle the owner's profile does not support is dropped.

## Different from the PRD, on purpose

- **The PRD's backup ad scraper is the default.** On Apify's free plan its first choice returns ten ads and does not say it stopped, which would turn into false "no ads found" alerts. `META_ADS_ACTOR` switches it.
- **The main product scraper is unchanged.** The PRD names `autofacts/shopify`. It is used only for brands with stock counts switched on, because the current one has been proven in real runs and the new one has not.
- **Links in Slack, not buttons.** Buttons need a Slack app that each brand installs. An incoming webhook needs one pasted address.
- **Price cuts of 5% or more are reported at once,** not after 14 days, as the client asked.
- **Postgres instead of Redis, and the existing folders instead of `src/`.** Nothing the PRD needs is missing from either.

## Consequences

- The Ad Library, stock-count and review readers were written from public documentation. None has been run for real, so the first run of each has to be checked by hand (`docs/pilot-guide.md`).
- On the free plan, $5 a month pays for every brand's checks. One ad lookup costs up to 17 cents.
- Email needs a Resend account with a verified domain. Without it Store setup says so, and alerts stay in the app.
- Changing `LINK_SIGNING_SECRET` stops the links in messages already sent.
