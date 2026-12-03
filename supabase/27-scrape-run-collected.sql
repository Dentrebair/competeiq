-- What a run collected, so a competitor's first run is visible even though it raises
-- no change alerts (there is nothing earlier to compare against).
--
-- A small summary written by the worker when a run succeeds: product count, price
-- range, how many are on sale, how many in stock. The card reads it to show what was
-- pulled. Null on every earlier run. Worker-owned; the operator already has SELECT on
-- scrape_runs (11). Additive and idempotent.

alter table public.scrape_runs add column if not exists collected jsonb;

grant update (collected) on public.scrape_runs to pipeline_worker;

-- --- Verify (the SQL editor shows only this last result) ---------------------

select
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'scrape_runs' and column_name = 'collected') as column_exists,
  has_column_privilege('pipeline_worker', 'public.scrape_runs', 'collected', 'UPDATE') as worker_can_write;
