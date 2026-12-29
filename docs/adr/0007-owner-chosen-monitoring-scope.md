---
status: accepted
---

# The owner chooses which products are monitored, and alerts claim only what was read

Every check used to read the 5 newest products of a store and compare them with everything seen before. A launch pushed an older product out of the 5, which was reported as removed, and every ongoing sale was reported again on every check.

The owner now chooses a **Monitoring Scope** per competitor before anything is read: a number of products, the whole store, or specific products by link. There is no reading ahead to count a store, so the real number is shown only after the first check.

- **A number means the same products every time.** The first check picks the newest N. Later checks follow those products, not whatever is newest that day. Saving a choice, even the same number, picks again.
- **Only the whole store reports launches and removals.** A launch must also be published after everything already known. Nothing is called removed unless the store was read to its end.
- **A sale is reported when it starts, and again only if it gets at least 5 points deeper.** Discounts compare the price and original price of the same size, because the Actor's product-level original price is the highest of any size.
- **A monitored product that could not be read is "missing", never removed.** The Actor skips an address the store refuses (HTTP 429) and still reports success.

## Considered options

- **A fixed limit for everyone (250).** Rejected by the owner: one brand may care about a single product and another about a whole store, and each product read costs money.
- **The newest N on every check.** Rejected: this is what produced the false removals.

## Consequences

- **Deliberate break from WF-02 parity.** ADR-0004's fixtures still pin the rest. The parity test states this one difference explicitly.
- **How products are re-read.** Up to 25 are picked out of the store's list by name, in the Actor (`storeKeywords`), however far down they have moved. More than that are read from the top of the list with some headroom (20%, at least 10), so a product pushed far down by many launches can go missing until the owner picks again. The filter has only been tried with five names, so it is not used for more yet.
- **A name can match other products.** The Actor looks for it in titles, tags and descriptions too. The extras are dropped but paid for, so a check of N products can cost up to N + 25. If one name matches more than that, a chosen product can be crowded out and shows as "couldn't be read".
- **Limits.** 500 products per check and 25 specific links, enforced in the form, the server action and the database (`supabase/30`).
- **In-flight changes.** A run stores the scope it was started with (`scrape_runs.scope`), so changing the choice mid-run cannot mix two sets of products.
- **Existing competitors** stay on the 5 newest products until their owner chooses.
- **Never read a product by its own link.** That was the first design. In a real test (2026-12-28) the Actor listed four of five products in stock, then 10 seconds later marked every one it read by link as sold out, and the store refused two of the five (HTTP 429). Read by name from the list a few minutes later, all five came back in one request with the right stock, one of them an older product outside the newest ten.
