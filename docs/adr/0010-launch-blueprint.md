---
status: accepted
---

# The Launch Blueprint compares what was already read, and code does all the arithmetic

The PRD (v2.0, section 7) asks for a "Launch Blueprint" for brands that are not selling yet, or are live and under $1M a year: how competitors price, discount and stock their products, and a first offer to test. It has two halves, made at different times.

    Build (worker, build_blueprint):  saved readings + public pages -> sort into categories (AI) -> count (code) -> report
    Plan (app, /api/launch-plan):     report -> write -> check -> fix (once) -> plan, or a safe note

- **It starts no scrape.** It reads the products each competitor's last successful check saved (`product_observations`), because the owner decides how many products are read and when (ADR-0007). A store that was only partly read is labelled so, and one that was never checked is named as missing.
- **The model never supplies a number.** In the build it only sorts category names into groups. In the plan it picks a price range by its id and code fills the range in. Every count, price and percentage is worked out in `lib/blueprint/`.
- **What it cannot know is written by code,** and shown above the figures: nobody outside a store can see its sales, an empty range may be one that was not read, one competitor is not a market.
- **Without AI there is still a comparison.** Products are then grouped by each store's own category names, and the report says so.
- **The plan and its channel drafts run on the channel agent** (ADR-0009): the same loop, checks, limits and daily spending cap. One check is added. For a store that already sells and does not match prices, a range below what it charges today is a price cut, and is refused.
- **Public pages are read one at a time per store,** with a pause, and once more after a "too many requests". A real store refused a page when three were asked for at once (2026-12-28).
- **A best-selling order is only believed when it differs from the same list sorted by name.** Some stores ignore the sort or draw the list in the browser. Those show "Not shown".

## Different from the PRD, on purpose

- **No `competitor_snapshots` table.** `product_observations` already holds every product each check read.
- **The plan is stored on the Blueprint** (`blueprints.plan`), and a new version replaces it. What each attempt cost stays in `agent_runs`.
- **The plan gets no lookups.** Everything it needs is in the comparison, so the PRD's `launch_offer_test` research question is dropped. Channel drafts keep theirs.
- **The fast model writes the plan,** for the reasons in ADR-0009.
- **Moving on to monitoring is a link, not one click.** Automatic checks cost money and are off until the owner turns them on for each store.
- **It works with the competitors the app allows today.** The PRD asks for 3 to 5. Each brand starts with 2 (ADR-0011), so nothing on the page asks for more than that.

## After the first live run

Both plans for owners who prefer bundles opened with free shipping, and four of six copied a competitor's $50 threshold. A plan for such an owner must now open with a bundle or a starter kit, checked in code. Not copying a competitor's threshold is only an instruction. The one plan written since, for an owner who prefers bundles, opened with a bundle.

## Consequences

- A comparison is only as good as the checks behind it. Choosing 5 products gives a comparison of 5 products.
- An open price range is a place to look, not proof of demand. The screen, the plan's instructions and chat all say so.
- Prices are for each product's cheapest size, so a large bag and a small one are not told apart.
- Website cues come from the home page alone. "Not seen" never means the store does not do it.
- Checks made before supabase/35 saved no category, so their products fall into categories by name, or into none without AI. The next check fixes that.
- Nothing here has been run against the live model yet.
