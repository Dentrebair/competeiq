# REAL-LEAD PRD: Alert decision experience and feedback

**Status:** Built. Not yet piloted with the operator.
**Scope:** Improvements to the existing alert workflow, feedback on the recommendations and options it produces, and a per-competitor timeline.
**Audience:** Product and engineering.

## Product direction

REAL-LEAD helps an ecommerce or D2C operator move from seeing a competitor change to understanding whether it matters and deciding what to do:

1. **What changed?** The observed event and its evidence.
2. **Why does it matter to this brand?** Relevance explained from the operator's own business context.
3. **What could I do?** Practical response options with their trade-offs.

Collected facts stay distinct from model interpretation and from operator-provided context. Recommendations are decision support, not automated business decisions.

## What this builds on

- Alerts carry a competitor, signal, summary, evidence, and where available a recommended action, an impact explanation and a business-impact score (0 to 100).
- The operator can generate deeper analysis on demand, which returns exactly two alternatives with trade-offs.
- Store Setup holds brand details, categories, price range, stated priorities and notes.
- Live signals are price, catalog, promotion and inventory. Other signals are not live and are not presented as monitored.

No new model calls, prompts or scores were added. Everything below reuses these.

## Target user and job

**User:** the operator of a single ecommerce or D2C brand, responsible for deciding how to respond to competitor moves, with limited time.

**Job:** "When a competitor makes a meaningful change, help me see the evidence, judge its relevance to my business, and choose a sensible next step without overstating what the data proves."

## Non-goals

- Changing the operator's prices, promotions, products or ads.
- Presenting recommendations as guaranteed outcomes or financial advice.
- Claiming a product-to-product match without a verified match.
- Changing any prompt, example or ranking automatically from feedback.
- Treating a chosen option as proof that it worked.

## Feature 1: Alert decision experience

### Behaviour

In the alert detail (Overview briefing, Alerts expansion and Intelligence page, all identical) the decision chain reads in order:

1. **Evidence:** the observation, with before and after figures where the signal records them.
2. **Why it matters:** the AI-written impact explanation, with the business-impact score.
3. **Suggested response:** the recommended action, then the on-demand alternatives.

### Requirements and how they are met

| Requirement | Behaviour |
|---|---|
| Severity and business impact are distinguishable | A line under the alert states that severity is the size of the move and business impact is how much it matters to the store. An unscored alert says "not scored for this alert". |
| The priority filter matches what it filters | The old "High-impact only" toggle filtered on severity. It is replaced by a priority dropdown: All priorities, High severity (critical or high, classified alerts only), High business impact (score of 70 or more). Alerts with no score never match the impact option, and the empty state says so. |
| Brand context is stated, with provenance | A collapsible "Based on your Store Setup" lists the details a reading could draw on, each tagged: You stated, Read from your store, or Inferred, may be wrong. With no profile it says the reading is general to the category. |
| Older alerts are not presented as if they used newer context | If Store Setup was saved after the alert was read, the list says the details may differ from what the reading used. |
| Honest unavailable states | A failed interpretation reads "No action available. The interpretation for this signal did not complete", which is different from "No single action is recommended". A missing score is never shown as low. |
| Unknowns are disclosed | A note beside the action says REAL-LEAD does not know margin, stock, or whether the product is the same as one of the operator's, and that nothing changes the store. |
| No false product matches | The price-position line compares against the operator's price range only and is worded as a position, not as a product match. |

## Feature 2: Feedback on recommendations

### Behaviour

Under each recommendation the operator is asked "Was this recommendation useful?" with **Useful**, **Not useful** and **I acted on it**. For "Not useful", an optional reason: wrong priority, not enough evidence, missing business constraint, not relevant to my store, other. Verdict and reason save immediately and can be changed. One verdict is kept per alert.

## Feature 3: Feedback on suggested options

### Principle

Feedback on options is **evidence about preferences**, not proof an option worked.

### Behaviour

Each suggested option has three choices: **I'll go with this**, **Skip**, **Doesn't fit**.
- **Doesn't fit** offers the same optional reasons.
- **I'll go with this** offers an optional, later "did it help?": It helped, It didn't help, Too early to tell. The wording states that choosing an option does not mean it worked. The answer is always the operator's own.
- Changing the choice clears any earlier outcome.
- Feedback is keyed by the option's title, so regenerating the analysis does not mix it up. The server accepts feedback only for options the saved analysis offered.
- The Overview digest shows options without these controls.

## Feature 4: Targeted context questions

Repeated feedback points to missing context. Once the same reason has been given on **two or more different alerts** (across recommendation feedback and rejected options, counted once per alert), optional questions appear above the Alerts table:

| Reason | Question |
|---|---|
| Wrong priority | Main business priority right now (asked again even if one is on file, showing the current answer) |
| Missing business constraint | Margin or discount limits; stock constraints |
| Not relevant to my store | Target customer |
| Not enough evidence, Other | None. Context cannot fix thin evidence |

Each question says why it is asked, can be answered or put off ("Not now"), and is never required. Chosen and skipped options never raise questions, since they show preference rather than something missing.

Answers are saved to the operator's profile (and can also be edited under Your business context in Store Setup) as their own words (`margin_limits`, `stock_constraints`, `target_customer`, or `priorities`), are editable, appear in "Based on your Store Setup" as stated, and are included as labelled "Stated" lines in the profile block sent with future readings. **The instructions the models follow do not change.**

## Feature 5: Competitor change history

On the **Competitors** page, the selected competitor shows a bar graph of how often it changed, from what REAL-LEAD was able to fetch. There is no separate page.

- **Graph:** one bar per day (last 30 days) or per week (90 days, all recorded), stacked and coloured by signal. Days or weeks with no recorded change are gaps.
- **Hover** a bar for the period, the number of recorded changes by signal, and any price moves in it (product, before, after).
- **Click** a bar to open that period's changes below the graph, each with its evidence and a link to Alerts for the analysis. Click again or Close to dismiss.
- **Range:** 30 days, 90 days or all recorded.
- **Coverage note:** says when recording started and that a day with no bar means no recorded alert, not that nothing changed.

Trust rules: built only from persisted alerts, never from the worker's baseline tables. Nothing is backfilled. Only live signals appear. The page reads the latest 1,000 alerts across competitors. When free-tier limits are enforced, the graph says the history is thin by design (weekly checks, 5 products per competitor).

## Human-reviewed improvement

Feedback never edits a prompt, example or ranking. The process is manual, and is written up with review queries in [feedback-review.md](./feedback-review.md):

1. Review recurring feedback. A pattern needs several alerts, not one.
2. Decide what is wrong: missing context, weak advice, or poor ordering.
3. Test any change against past alerts, including those that drew the feedback.
4. The operator approves before and after.
5. Keep business impact separate from severity in any ranking change.

## Data and ownership

| Item | Owner | Migration |
|---|---|---|
| `recommendation_feedback` (verdict and reason per alert) | App, written as the operator | 28 |
| `option_feedback` (choice, reason, outcome per option) | App, written as the operator | 29 |
| `brand_profile.margin_limits`, `stock_constraints`, `target_customer` | App writes; worker reads | 28 |

- The worker has no access to either feedback table and no write access to the profile.
- RLS is on and grants are column-level, as for the rest of the app.
- Both feedback tables cascade-delete with their alert.

## Trust guardrails

- Evidence before interpretation: the observation leads, analysis is labelled as AI-written.
- Missing data stays missing: a missing score or action is stated as unavailable, never shown as low or none.
- Recommendations are advisory and execute nothing.
- The acceptable rate for misleading claims (wrong product-match claims, unsupported recommendations, missing data shown as a negative) is zero.

## Success measures

Establish a baseline first, then evaluate with the operator during a pilot.

- **Decision time:** time from opening an alert to deciding to act, investigate or dismiss.
- **Recommendation usefulness:** share of sampled recommendations judged actionable and supported by evidence (the new feedback gives this directly).
- **Relevance quality:** share of explanations the operator agrees with, with false-positive examples.
- **Option fit:** share of options chosen versus rejected, and the reasons given.
- **Context coverage:** how often a raised question is answered, and whether later feedback on the same reason falls.
- **Trust guardrails:** count of misleading claims. Target: zero.

This is a single-client product, so validate through observed use and structured feedback before treating any threshold as general.

## Decisions to make with the operator

- Is 70 the right cut-off for "High business impact"? It is set in `HIGH_IMPACT_SCORE` (`lib/decision-context.ts`).
- Is two alerts the right threshold before a question is raised? It is `REPEAT_THRESHOLD` (`lib/feedback.ts`).
- Should the business-impact score stay numeric, move to labelled bands, or be plain language only? Validate understanding before changing it.
- Should the questions also appear on the Intelligence page? Today they appear only on Alerts.

## Not built

- A screen for reviewing feedback. Review is by SQL, in `feedback-review.md`.
- Ranking of alerts or options by learned preference.
- Any automatic prompt or example change.
