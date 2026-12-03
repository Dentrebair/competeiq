-- ============================================================================
-- REAL-LEAD — feedback on suggested options
--
-- Run AFTER 28. Additive and idempotent.
--
-- What the operator did with each option the deeper analysis offered: chose it,
-- skipped it, or rejected it (with an optional reason), and later, optionally,
-- whether it helped. This is evidence about PREFERENCES. A chosen option is not
-- proof the option worked, and `outcome` is the operator's own later judgement,
-- never inferred.
--
-- Keyed by (alert_id, approach): the analysis can be regenerated, which changes
-- option order, so the option's own title is the stable handle. App-owned; the
-- worker has no access, and nothing here edits a prompt.
-- ============================================================================

create table if not exists public.option_feedback (
  alert_id    bigint not null references public.alerts (id) on delete cascade,
  approach    text   not null check (char_length(approach) between 1 and 300),
  choice      text   not null check (choice in ('chosen', 'skipped', 'rejected')),
  reason      text   check (reason is null or reason in
                ('wrong_priority', 'not_enough_evidence', 'missing_constraint', 'not_relevant', 'other')),
  outcome     text   check (outcome is null or outcome in ('helped', 'did_not_help', 'too_early')),
  chosen_at   timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  primary key (alert_id, approach)
);

drop trigger if exists option_feedback_touch on public.option_feedback;
create trigger option_feedback_touch
  before update on public.option_feedback
  for each row execute function public.touch_updated_at();

alter table public.option_feedback enable row level security;

drop policy if exists "operator reads option feedback"   on public.option_feedback;
drop policy if exists "operator inserts option feedback" on public.option_feedback;
drop policy if exists "operator updates option feedback" on public.option_feedback;

create policy "operator reads option feedback" on public.option_feedback
  for select to authenticated using (true);
create policy "operator inserts option feedback" on public.option_feedback
  for insert to authenticated with check (true);
create policy "operator updates option feedback" on public.option_feedback
  for update to authenticated using (true) with check (true);

revoke all on public.option_feedback from anon, authenticated;
grant select on public.option_feedback to authenticated;
-- The conflict key is updatable too: supabase-js lists it in DO UPDATE SET (see 24).
grant insert (alert_id, approach, choice, reason, outcome, chosen_at) on public.option_feedback to authenticated;
grant update (alert_id, approach, choice, reason, outcome, chosen_at) on public.option_feedback to authenticated;

-- --- Verify (the SQL editor shows only this last result) ---------------------

select check_name, ok
from (values
  ('option_feedback exists', to_regclass('public.option_feedback') is not null),
  ('operator can read and write it',
     has_table_privilege('authenticated', 'public.option_feedback', 'SELECT')
     and has_column_privilege('authenticated', 'public.option_feedback', 'choice', 'INSERT')
     and has_column_privilege('authenticated', 'public.option_feedback', 'outcome', 'UPDATE')),
  ('worker has no access', not has_table_privilege('pipeline_worker', 'public.option_feedback', 'SELECT'))
) as t(check_name, ok);
