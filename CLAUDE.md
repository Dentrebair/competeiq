## Project: REAL-LEAD

### What it is
Competitor intelligence platform for ecommerce and D2C brands. A few invited brands share one app, each with its own login and data (ADR-0011). Monitors competitor websites 24/7 and delivers alerts when something commercially meaningful changes, with AI help on request — price drops, catalog launches, promotions, ad creatives, website changes, newsletter campaigns.

### Stack
- Next.js 16.4.6 (App Router, Turbopack) + React 19.2 + Tailwind CSS v4
- Supabase (PostgreSQL + Auth + Realtime)
- A Railway worker (this repo, `worker/`) plus pg-boss on the Supabase session
  pooler — the orchestration engine. n8n is fully retired; see "n8n retirement" below.
- Apify (data collection — Shopify scraper today; FB Ads Library, Trustpilot,
  Website Change Monitor are still `coming_soon` in `lib/signals.ts`)
- Gemini (Google) for every model call, through one small client, `lib/gemini.ts`
  (plain `fetch` against the Interactions API). Two tiers: *standard*
  (`gemini-3.8-flash`: discovery, sorting complaints and categories) and *reasoning*
  (`gemini-4-carbon`: alert analysis, chat, the briefing). **Every call is one an owner
  asked for (ADR-0015).** The old alert prompt is in `docs/n8n-claude-calls.md`, for history only. The product used to call Claude, so older
  rows and docs say so. `gemini-4-argon` was the reasoning model until Google retired it
  on 15 December 2026. Keep the reasoning tier at *low* thinking: at high, `gemini-4-carbon`
  thought for three minutes on one alert, cost about $0.38 and never answered.
- Resend (email) and Slack incoming webhooks for alerts (ADR-0012). Both off until set up: see "Environment variables".

**Node 22.12+ is required** (pg-boss 12). Use `nvm use 22` before any npm/next command.

### n8n retirement: complete

**n8n was undeployed on 2026-09-14.** Every piece of pipeline logic it used to
own now lives in this repository, in code, gated on parity fixtures and the
Apify console showing no leftover schedules or tasks (both confirmed before
`supabase/10-cutover-remove-apify.sql` ran). `docs/app-intelligence-migration-spec.md`
and ADRs 0003–0006 record the design; don't re-open those decisions.

What replaced what:

| n8n workflow | Replaced by |
|---|---|
| WF-02 (signal processor) | `worker/handlers/process-apify-run.ts` |
| Config Loader | `syncCompetitorSchedule()` in `app/actions/competitors.ts` |
| Manual Trigger (Run Now) | `runCompetitorNow()` in `app/actions/competitors.ts`, wired to the "Run now" button in `components/competitors/competitor-card.tsx` |
| WF-03 (digest) | `worker/handlers/generate-digest.ts` |
| Apify Tasks/Schedules | pg-boss schedules, one per active competitor, in `pgboss.schedule` |

`lib/n8n.ts` is deleted. `N8N_WEBHOOK_*` env vars no longer exist anywhere.
Apify tasks and Apify Schedules are no longer used — the worker starts every
scrape itself, on its own pg-boss cron.

### Architecture
The app is the interface layer. The intelligence engine is the worker — this
repo's own code, not an external orchestrator.

```
Worker's own pg-boss cron (per competitor, ADR-0005)
  └─ start_scrape ─> runs the Apify Actor directly
       └─ ACTOR.RUN.SUCCEEDED webhook ─> /api/webhooks/apify ─> enqueue process_apify_run
            └─ diff vs previous Baseline ─> fixed rules ─> writes alerts + Baseline to Supabase
                                                          │
browser <──── Supabase Realtime (WebSocket) ──────────────┘
  app ──── enqueue (pg-boss insert, as pipeline_intake) ────> worker   (outbound only)
```

**The app never receives data from the worker over HTTP.** The worker writes to
Supabase as the scoped `pipeline_worker` role; the browser learns about it over a
Realtime WebSocket straight to Supabase. Realtime does *not* call into Next.js
route handlers. `/api/webhooks/apify` **is** an inbound HTTP endpoint (ADR-0005
reversed the old "no inbound endpoint" rule) — but it only enqueues a job by run
ID; the worker refetches the run and dataset from Apify itself and never trusts
the webhook body.

### Worker jobs (`lib/queue/jobs.ts`, handlers in `worker/handlers/`)
- `start_scrape` — runs the Shopify scraper Actor for one competitor, reading only
  the products the owner chose (`planRead` in `lib/pipeline/run-scope.ts`, ADR-0007). Fired by
  that competitor's pg-boss schedule, or by Run Now (`runCompetitorNow()`).
  Before starting the Actor it runs a cheap pre-check of the store
  (`lib/store-compat.ts`) and records the verdict in `competitor_compat`.
  Apify has no preflight of its own, so this is how a password-protected or
  feedless store is refused *without* spending a run: the refusal is written
  to `scrape_runs` as a failed row with a `blocked:` id (`lib/scrape-runs.ts`),
  so the card shows why. A bot-protection warning does not block — Apify's
  proxies are a different network from ours.
- *(app, not the worker)* `/api/analysis` — "What it means for me" or "What I could do" under
  AI inference. Takes the alert and which of the two (`part`), and writes and saves only that. Streams
  the reasoning model's own step titles ("Evaluating the Options") as it works. A route rather than a server action
  for the same reason chat is: an action returns once, and a button that only says
  "working…" reads as broken. Shared client side by `useAnalysis` and
  `AnalysisProgress`.
- *(app, not the worker)* `/api/channel-draft` — a ready-to-use draft for one alert on one of
  the owner's channels, written only when that channel is opened (ADR-0009). The loop is
  `lib/agent/harness.ts`: at most two lookups, one draft, one fix, with limits in
  `lib/agent/limits.ts`. `lib/agent/guardrails.ts` rejects a draft in code. Every attempt is a row
  in `agent_runs`, which is what the daily spending limit is counted from.
  `npm run eval:drafts` runs 3 example moves against the live model and costs money, and
  `npm run eval:drafts -- plans` does the same for launch plans.
- `build_blueprint` — the comparison half of the Launch Blueprint (ADR-0010), for owners who
  are not selling yet or are under $1M a year. Compares the products each followed
  competitor's last successful check already saved, so it **never starts a scrape**. Reads
  their public pages itself, one at a time (free), and makes one small model call that only
  sorts category names. All figures are worked out in `lib/blueprint/`.
- *(app, not the worker)* `/api/launch-plan` — the 30-day plan for one Blueprint, written only
  when asked for on `/blueprint`. Runs on the channel agent's loop, checks and daily limit. The
  model picks a price range by id and never types a price.
- `process_apify_run` — keeps the monitored products (`applyScope`), applies the
  rules in `lib/pipeline/growth-rules.ts` (ADR-0008) against the Baseline, opens the page of a
  product that looks sold out and looks a new sale or sell-out up in Meta's Ad Library
  (`worker/evidence.ts`, `lib/ads/`), adds sale history and shipping (`worker/offers.ts`), writes alerts +
  Baseline in one transaction. **It calls no model.** `alerts.summary` is a sentence from
  `whatChanged()` (`lib/alert-facts.ts`), and the AI columns stay empty.
- `generate_digest` — the reasoning model with a JSON schema. About ten seconds. Only from the
  button on Reports, and only from unread changes at stores still followed, never a first check:
  the SQL in `worker/db/briefings.ts` and `tabOf()` in `lib/overview.ts` must agree. (`daily_briefing`
  is gone, and the worker unschedules it when it starts.)
- `send_message` — one email or Slack message for the alerts of one check, or a test message.
  `worker/deliver.ts` claims a row in `deliveries` first, so nothing is sent twice. Written by
  `lib/notify/`, which knows nothing about the database.
- `record_action` — what an owner did through a link in a message. Queued by `/api/go`, which
  trusts only the signed claim in the link (`lib/notify/links.ts`).
- `send_follow_ups` — hourly. Asks once how an alert went, a day after the owner did something
  with it, and sends Monday's summary. Starts no check and no AI.
- `build_review_brief` — "Real talk" on Reports (ADR-0014). What people on Reddit say about a competitor, and
  how its longest-running video ads open (`worker/listen.ts`, through ScrapeCreators, only with a key), then its
  1 to 3 star reviews when Reddit is quiet. The model groups them. Code counts people, checks quotes and copies the ad line.
  Off for every brand until `brands.max_review_briefs_per_month` is raised.
- `record_run_cost` — what a finished Apify run cost, read five minutes after it ends. Apify says
  $0 at the moment a run finishes, so never save the cost from there.
- `sweep_stale_runs` — the backstop for a lost completion webhook. Fixed,
  always-on schedule (once per minute, set up by the worker itself at
  startup — not per-competitor, never enqueued by the app). Finds any
  `scrape_runs` row stuck in `running`/`processing` for more than 3 minutes
  (real runs finish in seconds), re-polls Apify directly, and resolves it:
  hands a recovered SUCCEEDED to `process_apify_run`, or writes `failed`
  with a specific `apify_status` (`FAILED`/`TIMED-OUT`/`ABORTED` verbatim
  from Apify, or `UNREACHABLE`/`HUNG` for a failure Apify never confirmed).
  Replaced an earlier `check_apify_run` job that polled once 30 minutes
  after each run and rescheduled itself every 5 minutes until resolved —
  removed once this sweep made it fully redundant while resolving the same
  cases in minutes instead of 30, with no per-run reschedule chain that can
  break (a worker restart, exhausted retries, or Apify never resolving
  cleanly all silently broke that chain in production before this existed).

Consequence for the UI, and it is not optional: **no page waits for a digest.** Pages
load from Supabase at once. A digest is written only when it is asked for on Reports, and
Realtime shows it when the row lands. Enqueuing is a direct database insert, so `requestDigest()` either queues the
job or throws. There is no ambiguous "maybe it started" case.

### Two directions between the app and the worker

**Direction 1 — Apify → app → worker.** Apify fires `/api/webhooks/apify` itself
when an Actor run finishes. The route validates `x-webhook-secret` in constant
time, reads only `resource.id`, and enqueues `process_apify_run` — it does not
process anything itself. The worker resolves which competitor the run belongs to
from its own record (`scrape_runs`, supabase/08), never from the webhook body.

**Direction 2 — App → worker, via the queue.** The only way the app reaches the
worker. Four operator situations, all going through `lib/queue/intake.ts`
(`enqueue`/`setSchedule`/`clearSchedule`), which is `server-only`:

| # | Operator does | App does |
|---|---|---|
| 1 | Adds a competitor, having chosen what to monitor | `syncCompetitorSchedule()` sets a pg-boss schedule, and `start_scrape` is enqueued for the first check |
| 2 | Changes monitoring frequency | `syncCompetitorSchedule()` updates it |
| 3 | Clicks Run Now on a competitor | `runCompetitorNow()` enqueues `start_scrape` |
| 4 | Presses "Write a briefing" on Reports | `requestDigest()` enqueues `generate_digest`. Nothing in the app starts one by itself |

1 and 2 share one function — there is no separate endpoint. Run Now acts on a
competitor, not on one of its signals; there is no per-competitor Apify task
anymore, so nothing needs reconciling at that level.

Cadence is **per signal**. `signal_configs` holds a row for each of the eight
signals per competitor (`frequency_hours`, `enabled`), and `syncCompetitorSchedule()`
computes one pg-boss schedule per competitor at the fastest enabled, live
signal's cadence, never more than once a day (`lib/scheduling.ts`) — replacing the
separate Apify Schedules n8n used to create per competitor. No schedule exists until
the owner switches on automatic checks for that competitor (`auto_check`, off by default). The competitor is still the unit of
"which site"; the signal is still the unit of "how often".

### Database (Supabase)
Run in order; every file is additive and idempotent.

| File | Purpose |
|---|---|
| `00-base-tables.sql` | `competitors`, `alerts`, `competitor_products` as n8n had them. Run first on a new project. |
| `01-app-layer.sql` | RLS, `is_read`/`read_at`, `dedupe_key`, feed indexes, `digests` + lock, realtime publication |
| `02-signal-configs.sql` | `signal_configs` table + backfill of a row per signal per competitor |
| `03-ownership-hardening.sql` | Column grants (app vs n8n), delete-order trigger, conditional `signal_type` CHECK |
| `04-revoke-default-grants.sql` | Removes Supabase's default blanket grants that 03 left in place |
| `05-intelligence-layer.sql` | `brand_profile`, `competitor_suggestions`, `alert_analyses`, `conversations`, `messages`; `alerts.impact`/`confidence` |
| `06-dedupe-key-index-fix.sql` | Makes `alerts.dedupe_key` usable by `ON CONFLICT` |
| `07-pipeline-worker.sql` | `pipeline_worker` / `pipeline_intake` logins, `pgboss` schema, `pipeline_state`, `baseline_history` |
| `08-scrape-runs.sql` | `scrape_runs` — run→competitor lookup so `process_apify_run` never has to trust the webhook body |
| `09-worker-reads-brand-profile.sql` | Grants `pipeline_worker` select on `brand_profile` (needed by `generate_digest`) |
| `10-cutover-remove-apify.sql` | Drops `apify_task_id`, `apify_schedule_id`, and the delete-order trigger — destructive, gated on confirming the Apify console shows no live schedules/tasks first |
| `11-run-progress-and-delete.sql` | Fixes `alerts`/`competitor_products` FKs to `competitors` so a hard delete works; adds `status`/`error`/`updated_at` to `scrape_runs` plus Realtime, so the UI can show "Run Now" progress live |
| `12`–`14` | The inventory signal (8th, with its widened CHECK constraints), a brand profile that needs no website, and a grants repair for `competitor_suggestions` |
| `15`–`21` | Realtime for `signal_configs`, `scrape_runs.requested_signals`, run observability columns, `apify_status`, the `pipeline_worker` UPDATE policy on `scrape_runs` (19), and per-signal change tracking (`last_change_at`, `last_checked_at`, `change_count_30d`) |
| `22-competitor-match-and-compat.sql` | Match score/breakdown/compat on `competitor_suggestions` (plus a `filtered` status), and the worker-owned `competitor_compat` table |
| `23-digests-model-usage.sql` | `digests.claude_usage` → `model_usage`, now that nothing calls Claude (idempotent; 07's grant works on either side of it). Apply before the worker writes a briefing. |
| `25-competitor-compat-evidence.sql` | `competitor_compat.evidence` — what the pre-check measured about the feed, so a card can show how many of the signals *this store* supports are tracked (`lib/signal-coverage.ts`) |
| `24-alert-analyses-conflict-key-grant.sql` | Grants UPDATE on `alert_analyses.alert_id`. supabase-js's upsert lists the conflict key in `DO UPDATE SET`, so without it every analysis was generated and then failed to save ("permission denied for table alert_analyses") |
| `28-recommendation-feedback.sql` | `recommendation_feedback` (app-owned verdict + optional reason per alert) and three optional `brand_profile` answers (`margin_limits`, `stock_constraints`, `target_customer`) the worker reads as stated context. Feedback never edits a prompt; repeated reasons only raise optional questions (`lib/feedback.ts`). |
| `30-monitoring-scope.sql` | The owner's choice of products (`competitors.scope_*`), the scope each run used (`scrape_runs.scope`), last discount and publish date on the Baseline, `brands` (one row; every new table carries a `brand_id`), and `product_observations` (every product each run read, sizes included; worker-only). Apply after 29 and before deploying the app and worker. |
| `31-merchant-profile.sql` | The owner's own answers on `brand_profile`: `stage` (`early_prelaunch`, `early_live`, `growth`), `target_niche`, `pricing_posture`, `priority_90d`, `active_channels`, `hero_products` (up to 10), plus `brand_id`. Rules live in `lib/merchant-profile.ts` with CHECKs as the backstop, and `merchantProfileLines()` puts them in every model call. Apply after 30 and before deploying the app. |
| `32-automatic-checks.sql` | `competitors.auto_check`, off by default. While it is off the app saves no schedule and the worker refuses a scheduled `start_scrape`, so only the first check and Run now spend anything. On means once a day at most (`FASTEST_CHECK_HOURS`). Apply after 31 and before deploying the app and worker. |
| `33-growth-alerts.sql` | What an alert turned out to be (`alerts.event`, `facts`, `matched_product`, `move_channel`), Baseline columns the rules need (`last_regular_price`, `last_sold_out_pct`, `missing_since`), the worker's right to start a briefing, and the `drove_results` verdict. Apply after 32 and before deploying the app and worker. |
| `34-channel-drafts.sql` | `brand_rules` (the owner's own rules, given to every model call), `agent_runs` (one row per attempt at a draft, never changed), `channel_drafts` (the ones that passed, and what the owner did with them) and `agent_cache` (saved lookups). App-written; the worker only reads `brand_rules`. Apply after 33 and before deploying the app and worker. |
| `35-launch-blueprints.sql` | `blueprints` (the worker fills in the comparison, the app adds the plan, one in flight at a time), `product_observations.product_type`, and `blueprint_id` on `agent_runs`, `channel_drafts` and `conversations`, so an attempt, a draft or a chat can be about a Blueprint. Apply after 34 and before deploying the app and worker. |
| `36-pilot-brands.sql` | One brand per login (`brand_members`, `current_brand_id()`), `brand_id` on the older tables, a restrictive "own brand only" rule on every table a login can reach, limits per brand on `brands`, `usage_log` (what checks and AI cost), and `add_pilot_brand()` / `pilot_report()` for the SQL editor. Apply after 35 and right before deploying the app and worker. After re-running any older file, run every later one too, in order: an old file by itself takes back permissions later ones gave. |

| `37-ads-delivery-reviews.sql` | `competitors.facebook_page_url`; monthly limits for ad checks (10) and review briefs (0) and `show_stock_counts` (off) on `brands`; `ad_checks` (worker only), `brand_delivery` (the Slack address can be saved, never read back), `deliveries`, `alert_follow_ups`, `review_briefs`; and `pilot_action_report()` for the SQL editor. Apply after 36 and right before deploying the app and worker. |
| `38-access-requests.sql` | `access_requests`, who asked for access on the public homepage, and `request_access()`, the only way in: it adds a row for a visitor with no login, at most 200 a day, and never says what is already there. Read it in the SQL editor. Apply after 37 and before sharing the homepage. |
| `39-calculator.sql` | Lets "opened the profit calculator" count as doing something with an alert (`alert_follow_ups.first_action`). Apply after 38 and before deploying the app and worker. |

> **The original Supabase project was deleted** (found 2026-09-14). A new project
> is built by running every numbered file in `supabase/` in order (the migrations are additive and idempotent).

> The Supabase SQL Editor shows **only the last statement's result**. Files with
> several verification queries appear to run only the last one — they don't, but
> you won't see the earlier output. `04` folds every check into one query.

Tables: `competitors`, `alerts`, `competitor_products` (the pipeline's) plus
`digests`, `pipeline_state`, `baseline_history`, `scrape_runs` (added by the migration), and
`brands`, `brand_members`, `usage_log` (the pilot).

`scrape_runs` is the only worker-owned table the browser can read (11 grants
`authenticated` SELECT + Realtime) — purely so the UI can show "Run Now"
progress (`running` → `processing` → `succeeded`/`failed`). Nothing else
changes: the app still never writes it, and the worker is still the only
writer of every column.

Things that surprise people:
- `alerts.id` is **bigint**, not uuid. `digests.alert_ids` is `bigint[]` to match.
- `alerts.competitor_name` is denormalised — no join needed, and the alert
  survives its competitor being deleted.
- `alerts.severity` and `signal_type` are **free text**, not enums. Use
  `normalizeSeverity()` from `lib/types/database.ts` before styling on severity.
- Severity is set by fixed rules (`lib/pipeline/growth-rules.ts`, then `severityWithHistory()` and the page check), never by a model. On alerts from before ADR-0015 a model could lower
  one that touched none of the owner's main products, and `facts.lowered_from` keeps the original. `alertSurface()` (`lib/alert-events.ts`) decides
  whether an alert needs attention or belongs in the weekly digest.
- An owner who never discounts, or prefers bundles, is never shown a price cut as advice:
  `priceCutIn()` checks readings, briefings, options and drafts in code. Chat streams, so there it is only an instruction.
- `alerts.ai_available = false` is only on older alerts whose model call failed — the alert is
  *unclassified*, not low priority. Never render it as graded. New alerts always have a rating.
- A competitor monitors only the products its owner chose (ADR-0007). `catalog_change`
  can be reported only for the whole store, so use `scopeGap()` before showing it as tracked. Never have
  the scraper read a product by its own link: it reports every one as sold out.
- `competitor_products` is the pricing diff store (per-product `last_price`).
  RLS on, zero policies for the app's roles: the app cannot read it, by design
  (`pipeline_worker` can — that's the Baseline it diffs against).
- `signal_configs` **does** exist (`02-signal-configs.sql`) and is read by
  `app/competitors/page.tsx`. One row per competitor per signal, holding cadence.
  What is per-competitor rather than per-signal is the pg-boss schedule
  (`lib/scheduling.ts`) and Run Now.

### One signal vocabulary

Eight strings, used everywhere — `signal_configs.signal_type` and
`alerts.signal_type` hold the *same* value. There is no translation between "what
we monitor" and "what happened". Defined once in `lib/signals.ts`:

`sku_price_change` · `catalog_change` · `promo_discount` · `ad_creative` ·
`review_sentiment` · `website_change` · `newsletter` · `inventory_status`

Four are live (price, catalog, promotion, inventory); the rest are `coming_soon` in
`SIGNAL_AVAILABILITY`. Ad checks and review briefs (ADR-0012, 0014) are not signals: one adds proof to
an alert, the other is a monthly report.

`lib/signals.ts` deliberately has **no `server-only` marker and no imports** — the
browser feed needs these strings too. Putting them in a server-only module (like
`lib/supabase/server.ts`) would drag `server-only` into the client bundle via
`lib/supabase/client.ts` → `lib/types/database.ts`.

### Who owns which column

The app declares **desired** state. The worker reconciles it and writes back
**actual** state. Enforced by column grants in `03-ownership-hardening.sql`, not
by convention:

| Column | Owner | App may write? |
|---|---|---|
| `competitors.name/domain/url/active` | app | yes |
| `competitors.scope_mode/scope_limit/scope_handles` | app | yes |
| `competitors.auto_check` | app | yes |
| `competitors.scope_version` | database trigger | no |
| `brand_id` on every table | the login, or the worker | no |
| `brands.*` (limits, `active`) | SQL editor | no |
| `signal_configs.frequency_hours/enabled` | app | yes |
| `signal_configs.last_run_at/last_error` | worker | no |
| `alerts.is_read/read_at` | app | yes |
| everything else on `alerts` | worker | no |

`competitors.apify_task_id` and `signal_configs.apify_schedule_id` existed for
this same purpose in the n8n era and are now dropped (`10-cutover-remove-apify.sql`)
— the worker's schedule lives in `pgboss.schedule`, not on these tables at all.

**Deleting a competitor** (`deleteCompetitor()` in `app/actions/competitors.ts`,
wired to a confirm in `components/competitors/competitor-settings.tsx`) does
the guard the old delete-order trigger used to: `clearSchedule()` first, so a
deleted competitor can't leave its pg-boss cron firing forever against an id
that no longer resolves, then the row delete. `alerts.competitor_id` (`SET
NULL`) and `competitor_products` (`CASCADE`) both had to be fixed in
`11-run-progress-and-delete.sql` first — before that migration, deleting a
competitor with any alert or baseline row failed outright on the default FK
behavior. Soft delete (`setCompetitorActive(id, false)`, pause) is still the
everyday action for "stop watching this for now"; hard delete is for "this
was a mistake" or "gone for good" — alerts survive it (they keep their own
`competitor_name`), everything else the worker owns does not.

### Key rules
- The worker owns all pipeline logic (see "n8n retirement"). The app never processes signals directly — it only enqueues jobs and reads results over Realtime.
- **`lib/dal.ts` is the authorization boundary, not `proxy.ts`.** Every Server
  Component, Route Handler, and Server Action that touches operator data calls
  `requireUser()` first. Proxy does session refresh and an optimistic bounce only.
- Use `getUser()`, never `getSession()`, on the server. `getSession()` trusts the
  cookie without verifying the JWT.
  `proxy.ts` alone uses `getClaims()`, which checks the token's signature without asking Supabase and
  saves a wait before every page. That is safe only because `lib/dal.ts` still asks with `getUser()`
  before any data is read, so never copy it there. `/login` asks too, or an ended login would loop.
- RLS is enabled on every table and is not optional — the anon key ships to the
  browser. `snapshots` has RLS on with zero policies; the app must never read it.
- The app writes through the operator's own session so RLS stays a live backstop.
  It does **not** hold the service role key.
- Supabase self-signup must stay disabled; logins are created by hand and linked with `add_pilot_brand()` (`docs/pilot-guide.md`). A login with no active brand lands on `/no-brand`.
- **The homepage is the one page for strangers.** `proxy.ts` shows `/welcome` at `/` to anybody without a login, and an owner still gets the Overview there. It is also the only page search engines may list. `requestAccess()` (`app/actions/access.ts`) is the only action that needs no login.
- Supabase Realtime drives live updates. No polling from the frontend.
- **Several brands share the database, kept apart by row-level security (ADR-0011).** A new table a login can reach needs a `brand_id` (or a parent that has one) and an "own brand only" restrictive policy: `test/queue/brand-isolation.integration.test.ts` fails without them. App queries need no brand filter, and must never take a brand id from a request.
- **The worker and the job queue go around those rules.** Every worker query names its brand, taken from the competitor, digest or Blueprint in hand. Before the app queues or unschedules anything by id, it reads that id through the owner's session.
- Every AI call an owner sets off goes through `lib/ai-usage.ts` (or the channel agent), so it is counted against the brand's daily limit. Worker calls are recorded through `worker/spend.ts`.
- **An alert is never held back or worded as fact for want of proof.** If the ad lookup fails, the alert goes out as "ads not checked", which is not the same as "no ads found" (`lib/ads/match.ts`).
- What an owner did is recorded only from deliberate clicks. No open tracking, and "no time yet" never counts against a suggestion (`lib/feedback.ts`).
- Raw errors never reach owners. Log them and show a sentence from `userError()` or a `ShownError` (`lib/user-messages.ts`).
- Every page gets a fresh nonce and a Content-Security-Policy in `proxy.ts` (`lib/security-headers.ts`), so an inline script needs that nonce, and a new outside address needs adding there.
- Next's image optimizer is switched off in `next.config.ts`: it is a public endpoint with a history of serious holes, and nothing here uses it.
- **An owner's costs never leave their own pages (ADR-0013).** `hero_products[].costs` is never put in a model call, a message, a link or a log: `test/calculator/privacy.test.ts` checks it. The model is told only that matching would break a limit (`limitNote`), and code rejects that advice (`postureFor`). All profit figures come from `lib/calculator/margin.ts`, never from a model.
- `/calculator` is public and needs no login. It may be given public facts only (`CalculatorStart`). Filling in saved costs there after signing in is not built yet.
- The facts about an offer (`lib/offer-facts.ts`: buy button, sale history, shipping, ad mismatch) each have a way to say "we could not tell". Never say "first sale in 90 days" unless `full` is set.
- No plan names or prices in code. Limits are on `brands` (per brand) or in `lib/quotas.ts` (the same for all), and owners see theirs at `/account`.
- `lib/store-reader.ts` `get()` is the only way to fetch an address a person typed. It refuses private networks, redirects included.

### Where interface code goes
- `components/ui/` holds the shared parts: `button`, `field`, `choice-chip`, `segmented`, `fold`, `split`, `link-row`, `tag`, `notice`, `dialog`, `meter`, `chips`, `avatar`, `centered`, `empty`, `broken`, `icon`, `hue`, `brand`. Use them instead of styling a new button or box.
- **The look: electric blue, white cards, a yellow dot.** The owner asked for the font, colours and elements of novation.be (30 December 2026), and nothing else from it: no pictures and no wording. Every page opens on `bg-hero` with a small capital label, a heavy heading that ends in a yellow dot (`<Headline>`), one line and at most two buttons (`bright`, then `clear`). The first card overlaps its lower edge. Cards are `Panel` (or `CARD`): white with a hairline, on warm off-white. Corners are nearly square (4px on buttons, 10px on cards). Labels are small capital rectangles (`Tag`). Folds open with a plus. Big numbers are thin. Links are underlined, and one that leaves the page ends in an arrow.
- Headings are Outfit (`font-display`, on every `h1` and `h2`) and text is Inter, both through `next/font` in `app/fonts.ts`, which serves them from our own address. Give `PageHeader`, `PanelHeading`, `Dialog`, `Empty` and `PLACES` their headings without a full stop: `<Headline>` adds the dot, and leaves a question alone.
- The same look goes past the pages. A window (`Dialog`) and the chat open on a blue strip (`WindowHeader`). A page with nothing on it is an `Empty`. A page that breaks is `app/(app)/error.tsx`, or `Broken` when the menu is gone too, and neither ever shows what broke. The tab and phone icons (`app/icon.svg`, `favicon.ico`, `apple-icon.png`) are `BrandMark`, so redraw all of them together.
- Full strength is for the opening blue, the main button (`primary`) and `danger` (the unread count, confirming a removal). Everything else is a light tint with coloured icons and text (`-soft`, `-wash`, `-ink`), because the owner found strong colours too dark. The bright strength (`bg-red`) is only for bars, dots and switches. Icons stay small: 28px squares in rows, 36px beside a change. Tokens are in `app/globals.css`, each written once as `light-dark(light, dark)`. The owner picks light, dark or automatic on Account (`theme-choice.tsx`). Alert emails repeat the colours in `lib/notify/email.ts`.
- **Every colour has a job**, listed in `components/ui/hue.ts`: red is high or removed, amber medium or "not yet", green low, good news or starting a check, purple written by AI, blue the ordinary next step. The other five only tell pages, competitors and kinds of change apart, so never use them for how serious something is. Pick a colour by name (`tone="green"`, `hue="teal"`), never with a raw class. Text on every colour passes 4.5:1 in light and dark: check it again when changing one.
- Icons are drawn in `components/ui/icon.tsx`. Each page's name, heading, line, icon and colour are in `components/places.ts`, which the menu and `PageHeader` both read.
- The homepage is `app/welcome/page.tsx`, with its parts in `components/home/`. It may only claim what the app does today, so change both together. Its example stores are made up and say so (`examples.ts`). It leaves out prices, because none are set, and email and Slack alerts, until a real one has been sent.
- Five places in the menu, the most a phone's bottom bar holds: Overview, Alerts, Competitors, Reports, Store setup (`components/app-nav.tsx`). On a computer it is a white bar that stays at the top, and its parts give way by the bar's own width when the chat narrows it. Account sits behind the initials, and the Launch Blueprint is a sixth on a computer and a link on the Overview on a phone. Before adding a page, look for one it belongs on.
- Page layout comes from `components/page-header.tsx` (`PageHeader`, `PageBody`, `Panel`, `PanelHeading`).
- The page area is a CSS container, because opening the chat narrows it but not the window. Lay out with `@2xl:`, `@3xl:` and `@5xl:` there, never `md:`, `lg:` or `xl:`.
- A page that should keep itself up to date uses `components/live-refresh.tsx`. Never show "Live" without a subscription behind it.
- Dates and prices go through `lib/format.ts`. `Intl`'s `formatRange` spaces text differently in Node and browsers, which breaks the page as it loads.
- **Show little, and let the owner ask for more.** The Overview starts with four numbers that open the page behind them (`at-a-glance.tsx`) and ends with a four-step guide (`guide.tsx`). Between them it works in steps (`components/overview/changes.tsx`): competitors on the left, the open one's changes below it, and one reading on the right (in the list's place on a phone). It opens on the first change, so the right is never blank. `ChangeBrief` shows what was measured: one sentence, then two facts with the rest behind "Read more". Anything already answered or rarely needed is a `Fold` that says its state in a few words ("Automatic checks off"). Keep reading text to `max-w-2xl`, never the full page width. The model is held to 14 words a point (`ANALYSIS_SCHEMA`).
- **Nothing AI-written appears until somebody picks it (ADR-0015).** Each change has one closed purple part, `AiInference` (`components/alerts/ai-inference.tsx`), with a choice of what to write. Before adding a model call anywhere, find the click that asks for it. No check, timer, page load, email or Slack message may start one or show its text.
- One option at a time: `NextStep` (`components/alerts/next-step.tsx`) shows one and writes others only when "Show another option" is pressed. Proof and rating go in a `Fold` (`components/ui/fold.tsx`).
- One change reads the same everywhere: `AlertReading` (`components/alerts/alert-reading.tsx`) is the right-hand side of both Overview and Alerts. The old Intelligence page is part of Alerts now.
- What still waits for the owner is `needsAttention()` for a competitor in `followedBy()` (`lib/overview.ts`). The menu badge, the Overview and the "Important" tab all count with those, so they always agree. `tabOf()` there is the one rule for Important, Smaller and Earlier. Alerts of a store no longer followed are under "Earlier".
- The first check of a store is not a change. Use `isFirstCheck()` before counting or listing alerts as moves.
- `text-ink-muted` and `text-ink-faint` are dark on purpose: owners found the paler greys hard to read. Do not fade text with `opacity`.
- The Competitors screen is one card per store (`competitor-card.tsx`), with `competitor-settings.tsx` and the change history folded inside it. It is split by job in `components/competitors/`, and the worker's SQL by subject in `worker/db/`.
- **A click must answer at once.** `app/(app)/loading.tsx` shows the page's heading and an outline while its data loads. A database question takes about 0.2 seconds from far away, so a page asks everything together after `requireUser()`, never one after another (`readReadings()` takes no alert ids for that reason).

### Next 16 conventions (differ from 14/15 — check before writing code)
Read `node_modules/next/dist/docs/` for anything uncertain; `AGENTS.md` is
auto-generated by `next dev` and says the same.

- `middleware.ts` is deprecated → **`proxy.ts`**, exporting `proxy`. Runs on the
  `nodejs` runtime; not configurable to edge.
- `cookies()`, `headers()`, `params`, `searchParams` are **async** — synchronous
  access was removed, not deprecated.
- `revalidateTag(tag)` now needs a `cacheLife` profile: `revalidateTag(tag, 'max')`.
  Prefer `updateTag()` (read-your-writes) after operator mutations, and
  `refresh()` to refresh the client router from a Server Action.
- `next lint` is removed — run ESLint directly (`eslint.config.mjs`, flat config).
- Turbopack is the default for dev and build; no flags needed.
- `PageProps<"/route">` / `LayoutProps<"/route">` are generated globals. After
  adding a route, run `npx next typegen`.
- `cacheComponents` (PPR) is deliberately **off**. Enabling it is not a rename —
  it surfaces build errors for uncached data outside `<Suspense>`.

### Environment variables
See `.env.local.example`. Only these:

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
GEMINI_API_KEY           # web AND worker both need their own copy — see .env.local.example
GEMINI_MODEL             # optional — standard-tier model id (add its price to lib/model-cost.ts)
GEMINI_REASONING_MODEL   # optional — reasoning-tier model id
APIFY_API_TOKEN          # worker service only
APP_URL                  # worker service only — the WEB app's public URL, not the worker's
META_ADS_ACTOR           # worker, optional — another Apify scraper for Meta's Ad Library
SCRAPECREATORS_API_KEY   # worker, optional — Reddit and spoken video ads for review briefs
LINK_SIGNING_SECRET      # both services, same value, 32+ characters — signs links in messages
RESEND_API_KEY           # worker service only — email
EMAIL_FROM               # worker service only — the sender, on a domain verified in Resend
APIFY_WEBHOOK_SECRET     # both services — worker sets it, web's webhook route checks it
PIPELINE_WORKER_DATABASE_URL   # worker service only
PIPELINE_INTAKE_DATABASE_URL   # web service only
```

Both pipeline URLs connect through the session pooler, with TLS verified against
`certs/supabase-ca.crt`. Run the worker locally with `npm run dev:worker`, and the
queue tests (local Postgres 16+) with `npm run test:queue` — they also run the
worker's own SQL as the restricted `pipeline_worker` role against every migration.
`npm run test:queue` also runs every write the app makes as the signed-in operator
(`test/queue/operator-writes.integration.test.ts`), using the SQL shapes supabase-js
sends: grants and RLS are only ever wrong in production otherwise.
`npm run test:migrations` applies all migrations twice on a throwaway Postgres to check
they are additive and idempotent.

### Build status (updated 2026-09-15 — n8n cutover complete, pipeline verified live)

**Foundation (Step 3):** queue abstractions (`lib/queue/jobs.ts`,
`lib/queue/connection.ts` for TLS, `lib/queue/intake.ts` for the website side),
worker lifecycle (`worker/` — log, heartbeat, mode switch, graceful stop),
integration tests (`test/queue/worker.integration.test.ts` +
`scripts/test-queue.sh`). See `docs/step-3-worker-foundation.md`.

Not here on purpose: `SUPABASE_SERVICE_ROLE_KEY` (neither service needs it —
see "Key rules").

**Working, verified against a real Apify run:** login, `proxy.ts` auth gate,
alert feed over Realtime, competitor management (add/pause/resume/sync/**delete**
all reconcile a real pg-boss schedule, not a dead webhook call), all worker
jobs (`start_scrape`, `process_apify_run`, `generate_digest`, `sweep_stale_runs`),
the webhook route (`/api/webhooks/apify`), the run→competitor lookup
(`scrape_runs`), migrations 00→11.

**Confirmed working end-to-end (2026-09-15):** a real competitor
(deathwishcoffee.com) went through the full chain — Run Now → `start_scrape` →
Apify → webhook → `process_apify_run` → alerts written → visible in the
browser over Realtime. A second competitor (zillow.myshopify.com) correctly
produced no alerts because Apify itself rejected it as not a compatible
Shopify store — proof the pipeline distinguishes a real scrape failure from
"nothing changed" rather than silently swallowing it.

**UI, added after the first live test surfaced gaps in visibility:**
- Per-competitor "Run now" button shows live progress (`RunProgress` in
  `components/competitors/run-progress.tsx`, reading `scrape_runs` over
  Realtime) — running → processing → succeeded/failed, not just a click that
  might have done something.
- Pause is under Settings on each competitor's card, and Resume is on the card itself
  while it is paused.
- A failing signal's `last_error` is written on the card, never only in a hover tooltip.
- Hard delete (`deleteCompetitor()`), two-click confirm, clears the schedule
  before the row delete.
- Structured JSON logs (`console.error`/`log()`) added at every stage of
  `start_scrape` / `process_apify_run` / `sweep_stale_runs` and every app
  action's failure path, specifically so a Railway log search on `event` can
  answer "what did Run Now actually do" without guessing.

**Never verified:** the digest Realtime path specifically — whether a
`digests` UPDATE reaches a real browser tab. The `alerts` half of Realtime
delivery is now confirmed live; digest generation has not been triggered
against the real model outside unit tests yet. See
`docs/WF-03-handoff.md` (written for the n8n era but the underlying Realtime
mechanics are unchanged).

**Run once for real on Death Wish Coffee (2026-12-30), outside the live worker:** the Ad Library
lookup (30 ads, all readable, $0.17), `autofacts/shopify` (right prices and stock, $0.01) and
deeper analysis (12 seconds, $0.01). A store shows at most 100 of a size, so 100 is never used as a
count.

**Built from public documentation, never proven:** the review reader (that store uses Klaviyo
Reviews, which the scraper cannot read; it can read Judge.me, Loox, Yotpo, Okendo and Stamped.io),
and sending through Resend and Slack. Check the first real result of each by hand before trusting it.

### Decisions made
- **Releasing the digest lock on a failed enqueue is unconditional.**
  `enqueue()` is a direct database insert, not an HTTP round trip — it either
  queues the job or throws. Unlike the old n8n webhook call, there is no
  ambiguous "it may have started" timeout case, so `app/actions/digest.ts`
  always reaps the lock at zero age on failure. Safe for the same reason as
  before: the partial unique index guarantees the one `'generating'` row is the
  one just inserted.
- **The app owns the 6-hour digest staleness check.** `generate_digest` ignores
  any notion of staleness and generates whenever it runs. The app only enqueues
  it when a digest is genuinely due, and the partial unique index on
  `digests.status='generating'` prevents concurrent runs.

### Open
- **Rotate the credentials that were pasted into chat during setup**
  (`PIPELINE_WORKER_DATABASE_URL`/`PIPELINE_INTAKE_DATABASE_URL` passwords,
  `APIFY_API_TOKEN`) — advised during the live-test session, status unconfirmed.
  Rotate via `alter role ... with password '<new>'` for each pipeline role and
  regenerate the Apify token from the Apify Console, then update both
  `.env.local` and the Railway env vars for both services.
- `pipeline_state.mode` must be `'live'` for anything to run, Run Now included. It no
  longer starts scheduled checks by itself: those also need `competitors.auto_check`.
- Flip `pipeline_state.mode = 'live'` (`update public.pipeline_state set mode = 'live';`,
  no `id` column, it's a singleton row) once satisfied with testing.

### Handoff docs
- `docs/pilot-guide.md` — adding, watching, changing and ending a pilot brand
- `docs/n8n-claude-calls.md` — the old Claude prompts and schemas. The briefing's is ported
  verbatim into `lib/pipeline/digest-prompt.ts`. The alert one is no longer used
- `docs/WF-03-handoff.md`, `docs/wiring-app-to-n8n.md` — written for the n8n
  session; historical only, since there is no more n8n session to hand off to

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues; use the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Use the default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, and `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

This is a single-context repo with `CONTEXT.md` and `docs/adr/` at the root. See `docs/agents/domain.md`.
