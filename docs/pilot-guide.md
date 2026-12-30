# Running the pilot

How to add a pilot brand, watch how it is going, change what it may use, and end it. Everything here is done by you, in the Supabase dashboard.

The plan is 3 to 5 stores in each of three groups, in supplements, skincare, pet or coffee.

## Before the first brand

1. Run the database files you have not run yet, in order, ending with `37-ads-delivery-reviews.sql`. The last result should say `true` on every row.
2. Set `LINK_SIGNING_SECRET` on both Railway services, to the same value. `openssl rand -hex 32` makes one. For email, also set `RESEND_API_KEY` and `EMAIL_FROM` on the worker, after checking your sending domain in Resend.
3. Deploy the app and the worker straight after running the files. The old version cannot save competitor suggestions or start daily briefings once file 36 is in.
4. Sign in as yourself. Your own data should look exactly as before.
5. In Supabase, open **Authentication**, then the sign-in settings, and check that new sign-ups are off.
6. Check that `GEMINI_REASONING_MODEL` is not set to `gemini-4-argon` on either Railway service. Google has retired that model.
7. Click **Run now** on one competitor and check that it finishes, and that the prices on its card match their store.
8. In Store setup, switch on email or connect Slack, and send yourself a test message.

## Check the ad lookup once by hand

One real run on 30 December 2026 read 30 of Death Wish Coffee's ads correctly, for 17 cents, but no real alert has used it yet. The first time an alert says something about ads, open that competitor in [Meta's Ad Library](https://www.facebook.com/ads/library/) and compare the number of ads and the start date. If they differ, switch lookups off until it is fixed. Alerts carry on without them:

```sql
update public.brands set max_ad_checks_per_month = 0;
```

## Add a brand

1. In Supabase, open **Authentication**, then **Users**, then **Add user**. Enter the owner's email and a password.
2. In the SQL editor, run this with their brand name and email:

   ```sql
   select public.add_pilot_brand('Bean There', 'owner@example.com');
   ```

3. Send them the app's address and their login. Store setup is the first thing to fill in.

To let them follow more than 2 competitors, add the number: `add_pilot_brand('Bean There', 'owner@example.com', 5)`. To give a second person the same brand, run the same line with their email.

## What to check with each group

| Group | They should be able to | Ask them |
|---|---|---|
| Not selling yet | Finish Store setup without a store address, check 2 competitors, build a Launch Blueprint and ask for the 30-day plan | Would you test the offer it suggests? |
| Selling, under $1M a year | The same, plus pick their main products from their own store | Does the comparison match what you know about these competitors? |
| $1M a year or more | Get alerts from a second check, open a draft for one of their channels, and mark it used or not relevant | Would you have noticed this move without the app? |

For everyone, sit in on the first session if you can. Watch for the first place they stop and ask what something means.

## See how it is going

```sql
select * from public.pilot_report();     -- the last 14 days
select * from public.pilot_report(30);   -- the last 30
```

One row per brand:

| Column | What it tells you |
|---|---|
| `last_login` | Whether they came back |
| `checks_ok`, `checks_failed`, `median_check_seconds` | Whether checks work, and how long one takes |
| `check_cost_usd`, `ai_cost_usd` | What the brand has cost. Checks are Apify's own figure. AI is an estimate from Google's prices |
| `drafts`, `median_draft_seconds` | Channel drafts written, and how long one takes. The PRD asks for under 15 seconds |
| `used`, `got_results`, `not_relevant` | What they said about drafts and plans |
| `useful_alerts`, `unhelpful_alerts` | What they said about alerts |

Checks of a competitor that was deleted leave the counts, but their cost stays.

The pilot's main question is how many alerts were acted on within 48 hours of being sent:

```sql
select * from public.pilot_action_report();   -- the last 14 days
```

| Column | What it tells you |
|---|---|
| `alerts_sent`, `acted_within_48h`, `acted_pct` | Alerts that reached an email or Slack, and how many they acted on in time |
| `acted`, `no_time`, `not_relevant`, `got_results`, `not_answered` | What they said when asked |
| `messages_failed` | Messages that could not be sent. Store setup shows the owner why |
| `ad_checks`, `ad_check_cost_usd` | Ad lookups used, and what they cost |

## Change what a brand may use

Every brand starts with 2 competitors, 4 checks a day started by a person, and about $3 of AI a day. In the worst case that is about $5 a day for one brand: 4 checks of 500 products at about $0.45 each, before proxy costs, plus the AI.

```sql
update public.brands set max_competitors = 5, max_checks_per_day = 8, max_ai_usd_per_day = 5
 where name = 'Bean There';
```

Automatic daily checks are extra, and off until the owner switches them on for a competitor. Each owner sees their own limits, and what is left, under **Your limits**.

Apify's free plan gives $5 of use a month, shared by every brand. When it runs out, checks stop until the next month.

| Limit | Starts at | One costs about |
|---|---|---|
| `max_ad_checks_per_month` | 10 | Up to 17 cents |
| `max_review_briefs_per_month` | 0, off | 5 cents, plus a little AI |
| `show_stock_counts` | `false`, off | Up to twice the price of a check |

The PRD says to switch the last two on only after 5 to 10 brands on $1M or more have acted on alerts for two weeks. Try each on your own brand first, and compare the result with the competitor's site:

```sql
update public.brands set max_review_briefs_per_month = 2 where name = 'Bean There';
update public.brands set show_stock_counts = true where name = 'Bean There';
```

## End a pilot

```sql
update public.brands set active = false where name = 'Bean There';
```

Their login then sees a short message instead of the app, and their checks and briefings stop. Nothing is deleted, and setting it back to `true` brings everything back.
