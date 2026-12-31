---
status: accepted, partly replaced by ADR-0015 (AI writes only when asked)
---

# Fixed rules decide what is news and how much it matters; the model writes the words

The thresholds carried over from n8n reported a store-wide sale as ten separate alerts, called the end of a sale a price rise, and rated every product alike. The PRD (v2.0, section 6) sets rules per signal, and `lib/pipeline/growth-rules.ts` now holds them.

| Event | When | Severity |
|---|---|---|
| Sold out, or half its sizes sold out | On the change | High |
| Back in stock | On the change | Low |
| Promotion, 3 or more products | New or 5 points deeper, 10% or more | High if the middle discount is 15% or more, else medium |
| Promotion, 1 or 2 products | Same | Key product: high from 15%, else medium. Ordinary product: medium from 25%, else low |
| Any promotion | Another monitored competitor started one in the same category within 48 hours | High |
| Price rise or cut | Regular price moved 5% or more | High from 15%, else medium |
| Price cut that lasted | No higher price for 14 days | Medium, weekly digest only |
| Removed product | Missing in full reads at least 48 hours apart | Key product: high, else low |
| New products | Whole store only | Low |

Low goes to the weekly digest. High and medium need attention.

- **A key product** is one the owner picked by link, any product when they monitor 10 or fewer, or a likely bestseller (sold out again after a restock at least twice in 30 days). The PRD says "hero SKU" without defining it for a competitor's store.
- **The price rule follows the regular price**, and needs the price shoppers pay to have moved the same way. A sale starting or ending is the promotion rule's business.
- **The model names the owner's main product a change competes with**, from their own list. A clear "none" lowers the alert to low and keeps the original in `facts.lowered_from`. Any other answer changes nothing, so a slip by the model cannot hide an alert. This is the one place a model affects severity, and narrows ADR-0006.
- **The daily briefing** runs at 06:00 UTC, only while a competitor has automatic checks on, and only if something needing attention arrived since the last one.
- **The weekly digest** is put together from saved alerts when Reports is opened. No model, no schedule.

## Different from the PRD, on purpose

- **Price cuts are shown at once**, not after 14 days. The owner asked for this. The 14-day result is a second, quiet alert.
- **"Core" sizes** cannot be told from public data, so only the 50% share counts.
- **Discounts under 10%** are always ignored. The PRD's exception for a sitewide promotion gives no threshold.

## Consequences

- Parity with WF-02 (ADR-0004) now covers only the plain price rule, the request without a business profile, reading a reply, and the row that is saved.
- The rules only see what was read. With checks run by hand, "48 hours" and "14 days" are confirmed on the first check after that time has passed.
- A sale or stock change that starts and ends between two checks is never seen.
