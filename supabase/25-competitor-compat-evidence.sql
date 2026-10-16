-- Keep what the worker's pre-check found about a competitor's feed, not only its verdict.
--
-- competitor_compat held status + reasons. The pre-check also measures what the
-- store's feed can actually deliver (priced products, items on sale, whether stock
-- status is published). Saving that lets a competitor card say how many of the
-- signals this store can support are being tracked, instead of a fixed count.
--
-- Same shape as competitor_suggestions.compat.evidence. Null until the next check.
-- Table-level grants from 22 already cover it. Additive and idempotent.

alter table public.competitor_compat add column if not exists evidence jsonb;

-- --- Verify (the SQL editor shows only this last result) ---------------------

select exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'competitor_compat' and column_name = 'evidence'
) as evidence_column_exists;
