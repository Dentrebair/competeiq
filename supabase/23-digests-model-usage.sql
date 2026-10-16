-- digests.claude_usage -> digests.model_usage.
--
-- The briefing is no longer written by Claude, and the column holds whichever
-- model's token counts it was given. A rename keeps the column-level grants 07
-- gave the worker (privileges follow the column, not its name). Rows written
-- before the change keep their old shape inside the jsonb; the app's type allows it.
--
-- Idempotent: does nothing once renamed.
--
-- ORDER MATTERS when deploying: run this BEFORE the new worker writes a briefing.
-- The old worker writes claude_usage and the new one writes model_usage, so the
-- window between "migration applied" and "worker redeployed" has briefings that
-- cannot be saved. Apply it, then restart the worker straight away.

do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'digests' and column_name = 'claude_usage'
  ) and not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'digests' and column_name = 'model_usage'
  ) then
    alter table public.digests rename column claude_usage to model_usage;
  end if;
end $$;

-- Verify (the SQL editor shows only this last result).
select check_name, ok
from (values
  ('digests has model_usage',
     (select count(*) = 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'digests' and column_name = 'model_usage')),
  ('digests no longer has claude_usage',
     (select count(*) = 0 from information_schema.columns
       where table_schema = 'public' and table_name = 'digests' and column_name = 'claude_usage')),
  ('worker can still write model_usage',
     has_column_privilege('pipeline_worker', 'public.digests', 'model_usage', 'UPDATE'))
) as t(check_name, ok);
