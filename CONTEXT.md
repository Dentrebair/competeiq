# REAL-LEAD

A competitor-intelligence context for collecting commercial changes, evaluating their significance, and presenting alerts and digests to an operator.

## Intelligence

**Brand**:
One customer of the app: an invited store with its own logins, competitors, limits and data. A login belongs to one Brand and sees nothing of the others.
_Avoid_: Workspace, tenant, merchant, account

**Brand Profile**:
The operator's own business details and stated priorities, used to find
relevant competitors and interpret their changes in the operator's context.
It is context for decisions, not a monitored competitor.
_Avoid_: Competitor, monitored store

**Stage**:
How far along the operator's business is, as they state it: not selling yet, selling under $1M a year, or selling $1M or more. It decides which profile answers are needed and which goals make sense.
_Avoid_: Tier, plan, segment

**Main Product**:
One of the operator's own products they say matters most, chosen from their store or typed in. Never a competitor's product.
_Avoid_: Hero SKU, monitored product

**Product Costs**:
What one of the operator's Main Products costs them, and the lowest profit or price they accept. Optional, and seen by nobody else: never in a model call, a message or a link.
_Avoid_: Margin (a rough band the operator picks), COGS

**Profit Calculator**:
The page and window that work out, in code, what keeping the price, matching a competitor or selling a pack would leave the operator.
_Avoid_: Recommendation (it gives figures, not advice)

**Monitoring Scope**:
Which of a competitor's products the owner chose to monitor: a number of them, the whole store, or specific ones. Decided before anything is collected.
_Avoid_: Product limit, scan size

**Collection Run**:
One Apify execution for one competitor, together with the observations it returns.
_Avoid_: Scrape, workflow run

**Signal Evaluation**:
The process of comparing a Collection Run with the current Baseline and deciding, by fixed rules, which changes are news and how severe each one is.
_Avoid_: Detection, workflow step

**Alert**:
An operator-facing record of a commercially meaningful change found by Signal Evaluation.
_Avoid_: Event, notification, Delivery (that is the message about it)

**Digest**:
An AI-written briefing that summarizes recent Alerts and recommends the operator's next action. Written only on request.
_Avoid_: Report, email

**Weekly Digest**:
A week's quieter Alerts sorted into lists. Put together from saved Alerts, with no AI, so it is not a Digest.
_Avoid_: Weekly briefing

**Channel Draft**:
A ready-to-use text and short plan for one Alert on one of the operator's sales channels, written only when that channel is opened.
_Avoid_: Playbook, recommendation (that is the Alert's own)

**Launch Blueprint**:
A one-time comparison of the followed competitors' stores for an operator who is not selling yet or is under $1M a year, built only from what their last checks read.
_Avoid_: Market report (it covers only the followed stores)

**Price Map**:
The part of a Launch Blueprint that counts competitors' products by category and price range, and marks each range from Crowded to Open.
_Avoid_: Gap analysis (an open range is not proof of demand)

**Launch Plan**:
The short first-offer plan written from a Launch Blueprint, only when the operator asks for it.
_Avoid_: Strategy, Playbook

**Brand Rule**:
A rule the operator wrote in their own words, given to every model call.
_Avoid_: Guardrail (that is a check in code)

**Ad Check**:
One look at a competitor in Meta's public Ad Library, made only for a new sale or a sold-out product. Its result is part of the Alert. "Not checked" is never the same as "no ads".
_Avoid_: Ad scan, ad signal

**Sale History**:
How often a competitor put the same products on sale in the last 90 days, as far as our checks saw. "First" always means the first we saw, unless we watched closely for all 90.
_Avoid_: Promo calendar

**Delivery**:
One message to one place, an email address or a Slack channel, sent once.
_Avoid_: Notification, Alert (an Alert exists whether or not it was sent)

**Check-in**:
The one question an operator is asked about an Alert, a day after they did something with it, and the one about results a week after they acted.
_Avoid_: Survey, reminder

**Review Brief**:
What a competitor promises out loud in its video ads beside what its unhappy buyers say on Reddit and in 1 to 3 star reviews, with wording for the operator's own ads. Monthly at most, never urgent. Called "Real talk" on screen.
_Avoid_: Review sentiment (a signal nobody collects yet), Alert, Counter-script

**Key Product**:
A competitor's product whose changes rank higher: one the owner picked, any product when they monitor 10 or fewer, or a likely bestseller.
_Avoid_: Hero SKU, Main Product (that is the operator's own)

**Baseline**:
The latest accepted competitor observations, used as the comparison point for the next Collection Run.
_Avoid_: Snapshot, cache

**Baseline History**:
The record of how each Collection Run changed the Baseline, precise enough to reverse a single run.
_Avoid_: Audit log, price log

**Product Observation**:
What one Collection Run read about one product, including its sizes. Kept for every run, unlike the Baseline, which holds only the latest.
_Avoid_: Snapshot, scan result

## Processing

**Pipeline Mode**:
The server-side operating mode: `live` processes Collection Runs and starts scrapes; `paused` holds queued work without processing it.
_Avoid_: Feature flag, environment toggle

**Processing Job**:
A durable unit of background work claimed and leased by a worker.
_Avoid_: Task, workflow

**Authoritative Writer**:
The single pipeline permitted to create production Alerts and update the Baseline at a given time.
_Avoid_: Primary workflow, source of truth
