---
status: accepted
---

# AI writes only when the owner asks for it

Every alert used to arrive with an AI-written summary, a reading of what it meant and a suggestion. The owner found it too much text they had not asked for, and wanted a choice of what to have written instead. So nothing AI-written appears by itself any more. This replaces the parts of ADR-0006, 0008, 0012 and 0014 where a check, the morning or the hour made AI write something.

- **A check calls no model.** `process_apify_run` saves what was measured. `alerts.summary` is one plain sentence written by code (`whatChanged()` in `lib/alert-facts.ts`), and every screen and message leads with it. `impact`, `recommended_action`, `matched_product` and `move_channel` stay empty.
- **One closed part on each change, "AI inference", with a choice.** What it means for me, what I could do, ready-to-use text, or a question in the chat. Picking one writes only that, saves it, and opens it for free afterwards (`components/alerts/ai-inference.tsx`, `/api/analysis` with `part`).
- **Nothing is written on a timer.** The morning briefing and the monthly Real talk brief are gone as timed jobs. Both are written from their buttons on Reports.
- **Emails and Slack carry facts and links.** An older alert's AI text is not sent either.
- **What AI wrote before is kept,** behind the same choices, marked as saved.

## Consequences

- Severity comes from the fixed rules alone. The model used to lower a change that competed with none of the owner's main products, so a few more changes now count as important. Alerts lowered before keep that, and say so.
- `ai_available` now means "has a rating". It is false only on older alerts whose AI call failed.
- Nothing matches a change to one of the owner's products by itself. With one main product it is that one. With several, the owner picks it in the profit check, and until then a limit on any of them rules out advice to match a price.
- A check costs only what Apify charges, and AI costs only what an owner clicks.
- No migration. `alert_analyses` already holds the two parts in separate columns, and only the one asked for is written.
- The two shorter requests have not been tried against the live model yet. Check the first few by hand.
