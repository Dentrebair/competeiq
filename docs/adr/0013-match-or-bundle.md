---
status: accepted
---

# What matching a sale would cost, worked out by code

PRD v2.3 puts one question first: a rival cut their price, so should I match it or sell a bundle? A profit calculator answers it, and four new facts say how much the rival's move really matters. `supabase/39-calculator.sql` adds the one permission it needs.

- **All the arithmetic is code.** `lib/calculator/margin.ts` works out what is left when keeping the price, matching, selling a pack, or shipping for free. The model never does this sum and never sees it.
- **An owner's costs stay with the owner.** They are optional, saved on `brand_profile.hero_products[].costs`, and shown only to that brand. They are never put in a model call, an email, a Slack post or a link. When matching a sale would break a limit the owner set, the model is told which product and nothing else (`limitNote`), and code then rejects advice to match it (`postureFor` and `priceCutIn`).
- **The public page knows no costs.** `/calculator` needs no login, sends nothing it is given, and is also where the link in an alert message goes. That link carries public facts only: the rival's prices, and the name and price of the owner's product. The token sits after a `#`, so it is in no log. Filling in saved costs there after signing in is planned, not built.
- **Four facts, each allowed to say "we don't know".** What the buy button offers when a product is sold out, how often the store runs sales, what shipping adds, and whether an ad promises something its page does not show. Each comes from pages and history we already had or can read for free. None of them holds an alert back.
- **Severity still comes from fixed rules.** A preorder lowers a sell-out from high to medium. A first sale in 90 closely watched days raises a sale one step, unless we know nobody is advertising it. A routine sale lowers it one step, unless other followed stores are discounting the same thing.

## Different from the PRD, on purpose

- **"First sale in 90 days" is said only when we watched for 90 days, with no gap over three days.** Otherwise it reads "the first sale we've seen", with how many checks that rests on.
- **A lowest price alone warns, and shows no profit.** Profit needs the costs.
- **An ad cost never breaks a limit.** The PRD's formula subtracted it first, so a store could be "below your floor" with no cut at all. Limits are compared with profit before ads.
- **Extra shipping for a second item is asked for, not assumed.** The PRD adds $1, whatever the currency.
- **Price cuts of 5% or more are still reported at once,** as the client asked.
- **The token is after a `#`, not in `/calc?t=`,** because addresses are written to logs.

## Consequences

- The rules for buy buttons and shipping were checked on 45 product pages and 11 stores, saved on 31 December 2026. None of those pages took preorders and none of 30 saved ads made an offer, so both rules rest on made-up examples until a real one appears.
- Many stores draw their buttons and shipping terms in the browser. There we say nothing, or that we could not see it.
- What a store charges for shipping counts as money in, so giving it away costs exactly that. It is asked for and never guessed. Left empty, the sums are the PRD's own.
