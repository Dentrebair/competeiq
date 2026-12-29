---
status: accepted
---

# One bounded agent writes channel drafts on demand, and code decides whether they are shown

The PRD (v2.0, sections 8 and 11) asks for a "Stage 2 Channel Strategist": a ready-to-use draft per sales channel, written when the owner opens that channel. `lib/agent/harness.ts` runs it.

    look up (optional, once) -> write -> check -> fix (once) -> draft, or a safe note

- **The model proposes, code disposes.** `checkDraft()` rejects a price cut the owner has ruled out, a price or percentage that is not in the evidence, a product they do not list, invented sales figures, making a new product to answer a launch, and links to anywhere but their own store. One rewrite, then a factual note instead of the draft.
- **Evidence is measured, not written.** Figures may come from the owner's profile, the alert's stored measurements and what was looked up. The alert's own AI-written text is shown to the model but does not count, so one model's slip cannot become the next one's fact.
- **Lookups are read-only and addressed in code.** The model picks one of three (the owner's products, the competitor's page, channel research) and never supplies a URL. Research is asked in general terms, so neither the owner nor the competitor is named in a web search, and one answer serves every alert that month.
- **Limits are in `lib/agent/limits.ts`**: 3 model calls, 2 lookups, about $0.05 a draft, $1 a day. Spending is counted from `agent_runs`, which the app can add to and never change. If today's spending cannot be read, nothing is written.
- **The discount rule now covers all saved advice.** Alerts and briefings are asked again once and then saved without the action. An option that breaks it is left out. Chat streams as it is written, so there it remains an instruction.
- **Drafts learn from answers given on drafts.** Up to five are shown to the next one. Feedback on an alert's own recommendation still never changes what a model is told (supabase/28).

## Different from the PRD, on purpose

- **45 seconds, not 15.** One that is too tight turns a slow answer into no answer. The first live run (2026-12-28, 12 drafts and 7 plans, none needing a rewrite) took 6 to 13 seconds and under half a cent each, so there is room to tighten it once drafts that need a rewrite have been timed.
- **The fast model, not the reasoning one.** The reasoning tier costs several times more per word, and more thinking than "low" takes it past the PRD's limit.
- **Lookups are asked for together, on the first turn,** so there is always a turn left to fix the draft.
- **Postgres, not Redis,** holds saved lookups, and the code sits in this repo's folders rather than `src/`.
- **`brand_rules` holds only rules the owner wrote.** The PRD's suggested rules, and the weekly job that proposes them, come after v1.

## After the first live run

The first six drafts all passed, and three carried a promise nobody had made: a batch about to sell out, fast dispatch, visibly renewed skin. All six rated themselves high confidence. So:

- **Customer-facing text may only promise what the owner told us** (`unbackedClaim`): stock running out, delivery speed, ingredients, results, reviews. A competitor's own words do not count as backing.
- **High confidence needs a lookup.** Without one, the harness records medium.

The checks are word lists, so they miss new wording. Later drafts still said "we roast fresh to order", since added, and "lasting hydration", which passes.

## Consequences

- The checks read words. They cannot tell good advice from bad, and unusual phrasing can get past them. The screen says to read a draft before using it.
- Only the discount rule is enforced. The owner's other rules are free text, so the model is told them and nothing verifies them.
- Prices in `lib/model-cost.ts` are typed in by hand. An unlisted model is charged at a high guess, so limits trip early rather than late.
- The harness runs any task with this shape. The Launch Blueprint's plan and drafts use it too (ADR-0010).
