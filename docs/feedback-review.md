# Reviewing recommendation and option feedback

Feedback is **evidence about the operator's preferences**, not proof that a recommendation worked. A chosen option means the operator preferred it, and "it helped" is only their own later answer.

Nothing in REAL-LEAD changes a prompt, example or ranking from feedback automatically. The only automatic effect is the optional questions (`lib/feedback.ts`), whose answers are stored as the operator's own words in Store Setup.

## What is collected

| Table | What | Written by |
|---|---|---|
| `recommendation_feedback` | useful / not useful / acted on, optional reason, per alert | operator (28) |
| `option_feedback` | chosen / skipped / rejected per suggested option, optional reason, optional later outcome | operator (29) |

## Review queries

Recurring reasons for rejection (what the system keeps missing):

```sql
select reason, count(*) as times, count(distinct alert_id) as alerts
from option_feedback where choice = 'rejected' and reason is not null
group by reason order by times desc;
```

Options the operator keeps choosing or rejecting, for a human to read for strategy patterns:

```sql
select choice, approach, count(*) as times
from option_feedback group by choice, approach order by times desc limit 50;
```

Chosen options and what the operator later said (small numbers, read each one):

```sql
select a.competitor_name, o.approach, o.outcome, o.chosen_at
from option_feedback o join alerts a on a.id = o.alert_id
where o.choice = 'chosen' order by o.chosen_at desc;
```

## Before any prompt, example or ranking change

1. **Read the recurring feedback** above. A pattern needs several alerts, not one.
2. **Decide what is wrong**: missing context (ask for it, the questions already do), weak advice (refine the prompt or examples), or poor ordering (ranking).
3. **Test against past alerts.** Re-run the changed prompt on a set of earlier alerts, including the ones that drew the feedback, and compare old and new output by hand.
4. **Operator approves** the before and after.
5. **Keep business impact separate from severity** in any ranking change.
6. Prompt text is pinned by `test/pipeline/*parity*`. Update the test in the same change, deliberately.
