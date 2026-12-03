-- ============================================================================
-- REAL-LEAD — feedback on recommendations, and the context it asks for
--
-- Run AFTER 27. Additive and idempotent.
--
-- 1. recommendation_feedback: the operator's verdict on an alert's recommendation
--    (useful / not useful / acted on) with an optional reason. One row per alert,
--    replaced when the operator changes their mind. App-owned: the worker never
--    reads or writes it, and nothing in it changes a prompt by itself. Repeated
--    reasons only surface a question for the operator to answer.
-- 2. brand_profile gains three optional free-text answers, the operator's own
--    words like `priorities` and `notes`: margin_limits, stock_constraints,
--    target_customer. The worker already has SELECT on the whole table (09), so
--    its next read picks them up; it gets no write access.
-- ============================================================================

create table if not exists public.recommendation_feedback (
  alert_id    bigint primary key references public.alerts (id) on delete cascade,
  verdict     text not null check (verdict in ('useful', 'not_useful', 'acted_on')),
  reason      text check (reason is null or reason in
                ('wrong_priority', 'not_enough_evidence', 'missing_constraint', 'not_relevant', 'other')),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

drop trigger if exists recommendation_feedback_touch on public.recommendation_feedback;
create trigger recommendation_feedback_touch
  before update on public.recommendation_feedback
  for each row execute function public.touch_updated_at();

alter table public.recommendation_feedback enable row level security;

drop policy if exists "operator reads feedback"   on public.recommendation_feedback;
drop policy if exists "operator inserts feedback" on public.recommendation_feedback;
drop policy if exists "operator updates feedback" on public.recommendation_feedback;

create policy "operator reads feedback" on public.recommendation_feedback
  for select to authenticated using (true);
create policy "operator inserts feedback" on public.recommendation_feedback
  for insert to authenticated with check (true);
create policy "operator updates feedback" on public.recommendation_feedback
  for update to authenticated using (true) with check (true);

revoke all on public.recommendation_feedback from anon, authenticated;
grant select on public.recommendation_feedback to authenticated;
-- supabase-js upserts list the conflict key in DO UPDATE SET (see 24), so the
-- key is updatable too.
grant insert (alert_id, verdict, reason) on public.recommendation_feedback to authenticated;
grant update (alert_id, verdict, reason) on public.recommendation_feedback to authenticated;

alter table public.brand_profile add column if not exists margin_limits     text;
alter table public.brand_profile add column if not exists stock_constraints text;
alter table public.brand_profile add column if not exists target_customer   text;

grant insert (margin_limits, stock_constraints, target_customer) on public.brand_profile to authenticated;
grant update (margin_limits, stock_constraints, target_customer) on public.brand_profile to authenticated;

-- --- Verify (the SQL editor shows only this last result) ---------------------

select check_name, ok
from (values
  ('feedback table exists',
     to_regclass('public.recommendation_feedback') is not null),
  ('operator can read and write feedback',
     has_table_privilege('authenticated', 'public.recommendation_feedback', 'SELECT')
     and has_column_privilege('authenticated', 'public.recommendation_feedback', 'verdict', 'INSERT')
     and has_column_privilege('authenticated', 'public.recommendation_feedback', 'reason', 'UPDATE')),
  ('worker has no access to feedback',
     not has_table_privilege('pipeline_worker', 'public.recommendation_feedback', 'SELECT')),
  ('operator can save the new profile answers',
     has_column_privilege('authenticated', 'public.brand_profile', 'margin_limits', 'UPDATE')
     and has_column_privilege('authenticated', 'public.brand_profile', 'stock_constraints', 'INSERT')
     and has_column_privilege('authenticated', 'public.brand_profile', 'target_customer', 'UPDATE')),
  ('worker still cannot write the profile',
     not has_table_privilege('pipeline_worker', 'public.brand_profile', 'UPDATE'))
) as t(check_name, ok);
