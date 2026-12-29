-- ============================================================================
-- REAL-LEAD — automatic checks are off until the owner switches them on
--
-- Run AFTER 31, and BEFORE deploying the app and worker. Additive and idempotent.
--
-- Every check costs money, so none starts by itself. A new or existing competitor
-- is checked when it is added and when the owner presses Run now. Switching
-- auto_check on for a competitor adds one check a day at most.
--
-- pipeline_state.mode is a different switch: it has to be 'live' for anything to
-- run at all, Run now included. Before this file, 'live' also started the schedules
-- saved while it was paused, some of them every 3 hours. The worker now refuses a
-- scheduled check for any competitor whose auto_check is off.
-- ============================================================================

alter table public.competitors add column if not exists auto_check boolean not null default false;

grant update (auto_check) on public.competitors to authenticated;

-- --- Verify (the SQL editor shows only this last result) ---------------------

select check_name, ok
from (values
  ('automatic checks are off unless switched on',
     (select column_default = 'false' from information_schema.columns
       where table_schema = 'public' and table_name = 'competitors' and column_name = 'auto_check')),
  ('operator can switch them on and off',
     has_column_privilege('authenticated', 'public.competitors', 'auto_check', 'UPDATE')),
  ('worker can see the switch',
     has_column_privilege('pipeline_worker', 'public.competitors', 'auto_check', 'SELECT'))
) as t(check_name, ok);
