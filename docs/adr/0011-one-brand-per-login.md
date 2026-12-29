---
status: accepted
---

# Each login belongs to one brand, and the database keeps brands apart

The PRD's pilot (v2.0, checklist 33) puts 9 to 15 stores on one app. Until now there was one brand, and every row-level security rule was `using (true)`: any login could read and change everything. `supabase/36-pilot-brands.sql` gives each login one brand and limits every table to it.

- **The database decides, not the app.** The app reads and writes through the owner's own session, so the brand comes from `auth.uid()` in `current_brand_id()`. No request, form or model answer ever carries a brand id. The app's queries did not have to change, and one that forgets about brands still returns one brand's rows.
- **The rules are restrictive.** Several older files recreate their open rules each time they run. A restrictive rule narrows whatever the others allow, so re-running one of them, or adding a new open rule by mistake, cannot open a table up again.
- **A row cannot point at another brand's row.** Foreign keys ignore row-level security, so the rules also check the alert, briefing or Blueprint a new row is about.
- **The worker has no login, so it must be told the brand.** It takes it from the competitor, briefing or Blueprint it is working on. With several brands and nobody named, `default_brand_id()` is null and the write fails. It never falls back to the first brand.
- **The job queue goes around row-level security.** An id that comes from a browser is read through the owner's session before a job is queued or a schedule is cleared.
- **Limits belong to the brand** (`brands.max_competitors`, `max_checks_per_day`, `max_ai_usd_per_day`), not to the code. Only the SQL editor can change them. The competitor limit and daily checks are enforced in the database once the pipeline is live, like the limits before them.
- **What was spent is kept in one place that nobody can edit** (`usage_log`), and survives deleting a competitor. Otherwise deleting one and adding it again would hand back a used check. Channel drafts keep their fuller record in `agent_runs`, and the daily limit adds the two.
- **An AI answer stopped part way is charged an estimate.** Google only reports a cost at the end, so closing the page early would otherwise be a way around the limit.
- **Addresses are checked before they are read** (`lib/public-address.ts`). The app and worker fetch any store address an owner types, so every address and redirect must lead to the public internet.

## Different from the PRD, on purpose

- **No billing, plans or OAuth,** which the PRD leaves until after v1. A pilot brand is added with one line in the SQL editor (`docs/pilot-guide.md`), and sign-up stays closed.
- **One brand per login.** Nobody in the pilot needs two, and choosing between brands on every page is a feature of its own.
- **Four checks a day per brand, where the PRD suggests one.** One would leave a new owner unable to check their second competitor on the first day. Run now is still held to once a day per competitor.

## Consequences

- One Apify account and one Gemini key pay for every brand. The limits cap each brand, not the total.
- The daily AI limit is checked before a request starts, so requests sent at the same moment can pass it together by a little.
- A store's name is looked up, checked, then fetched. A name that changes its answer in between is not caught. The request is only ever a GET, and its raw reply is never shown.
- Ending a pilot (`brands.active = false`) hides everything from its logins and stops its checks. It deletes nothing.
- After re-running an older database file, run every later one too, in order. The separation holds either way, but an older file run by itself takes back permissions that later ones gave. That was already true before this change.
- Realtime uses the same rules to decide who receives a change. That has been tested as SQL, not yet with two real browsers.
