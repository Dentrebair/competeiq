-- How much a competitor's move matters to the operator's own business, as a percent.
--
-- Written by the worker's interpretation call, which scores each change against the
-- saved business context (Store Setup). Null on every earlier alert, on any alert
-- where the model call failed, and when no business context was saved: a score with
-- nothing to score against would be a guess, so it is left out rather than invented.
--
-- Worker-owned like the rest of the interpretation; the app only reads it (alerts
-- already grants SELECT to the operator). Additive and idempotent.

alter table public.alerts add column if not exists impact_score smallint;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'alerts_impact_score_check') then
    alter table public.alerts
      add constraint alerts_impact_score_check
      check (impact_score is null or (impact_score >= 0 and impact_score <= 100));
  end if;
end $$;

grant insert (impact_score) on public.alerts to pipeline_worker;

-- --- Verify (the SQL editor shows only this last result) ---------------------

select
  exists (select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'alerts' and column_name = 'impact_score') as column_exists,
  has_column_privilege('pipeline_worker', 'public.alerts', 'impact_score', 'INSERT') as worker_can_write;
