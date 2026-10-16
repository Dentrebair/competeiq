-- Let the operator re-save an alert's analysis: grant UPDATE on alert_analyses.alert_id.
--
-- The app saves an analysis with an upsert on alert_id. supabase-js (PostgREST)
-- turns that into
--     INSERT ... ON CONFLICT (alert_id) DO UPDATE SET alert_id = excluded.alert_id, ...
-- which lists EVERY column, the conflict key included, so it needs UPDATE on
-- alert_id too. 05 granted UPDATE on the other four columns only, so generating an
-- analysis worked and then saving it failed:
--     permission denied for table alert_analyses
-- Postgres checks this before it knows whether there is a conflict, so it failed
-- every time, first save included.
--
-- Harmless: alert_id is unique and references alerts, and RLS still scopes the row
-- to the operator, so this cannot create a second analysis for an alert or point
-- one at something that does not exist.
--
-- Additive and idempotent.

grant update (alert_id) on public.alert_analyses to authenticated;

-- Verify (the SQL editor shows only this last result).
select check_name, ok
from (values
  ('operator can update alert_analyses.alert_id',
     has_column_privilege('authenticated', 'public.alert_analyses', 'alert_id', 'UPDATE')),
  ('operator still can update the other analysis columns',
     has_column_privilege('authenticated', 'public.alert_analyses', 'deeper_impact', 'UPDATE')
     and has_column_privilege('authenticated', 'public.alert_analyses', 'alternatives', 'UPDATE')),
  ('operator still cannot update when the analysis was created',
     not has_column_privilege('authenticated', 'public.alert_analyses', 'created_at', 'UPDATE'))
) as t(check_name, ok);
