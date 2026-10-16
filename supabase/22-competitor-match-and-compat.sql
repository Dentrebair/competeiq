-- Match scoring on suggestions, and a persisted pre-Apify compatibility check.
--
-- 1. competitor_suggestions gains the match score the operator ranks by, the
--    breakdown behind it, and the pre-check result found at suggestion time.
--    A fourth status, 'filtered', records candidates scored below the display
--    threshold so they are never proposed again (an operator "dismissal" would
--    be the wrong word for something they never saw).
-- 2. competitor_compat holds the worker's check of each competitor's site,
--    re-run before every Apify run. Worker-owned: the app only reads it.
--
-- Additive and idempotent.

-- --- 1. competitor_suggestions ---------------------------------------------

alter table public.competitor_suggestions
  add column if not exists match_score     smallint,
  add column if not exists match_breakdown jsonb not null default '[]'::jsonb,
  add column if not exists compat          jsonb not null default '{}'::jsonb;

alter table public.competitor_suggestions
  drop constraint if exists competitor_suggestions_status_check;
alter table public.competitor_suggestions
  add constraint competitor_suggestions_status_check
  check (status in ('suggested', 'accepted', 'dismissed', 'filtered'));

grant insert (match_score, match_breakdown, compat)
  on public.competitor_suggestions to authenticated;
grant update (match_score, match_breakdown, compat)
  on public.competitor_suggestions to authenticated;

-- --- 2. competitor_compat ---------------------------------------------------

create table if not exists public.competitor_compat (
  competitor_id uuid primary key references public.competitors (id) on delete cascade,
  -- ok      : every deterministic check passed
  -- warning : something looks off from our network (e.g. a bot challenge) but
  --           Apify's own proxies may still read the site, so a run goes ahead
  -- blocked : a hard failure (password page, no product feed); no run is started
  status        text not null check (status in ('ok', 'warning', 'blocked')),
  reasons       jsonb not null default '[]'::jsonb,
  checked_at    timestamptz not null default now()
);

revoke all on public.competitor_compat from anon, authenticated;
grant select on public.competitor_compat to authenticated;
grant select, insert, update on public.competitor_compat to pipeline_worker;

alter table public.competitor_compat enable row level security;

drop policy if exists "operator reads competitor compat" on public.competitor_compat;
create policy "operator reads competitor compat" on public.competitor_compat
  for select to authenticated using (true);

drop policy if exists "worker reads competitor compat" on public.competitor_compat;
create policy "worker reads competitor compat" on public.competitor_compat
  for select to pipeline_worker using (true);

drop policy if exists "worker writes competitor compat" on public.competitor_compat;
create policy "worker writes competitor compat" on public.competitor_compat
  for insert to pipeline_worker with check (true);

drop policy if exists "worker updates competitor compat" on public.competitor_compat;
create policy "worker updates competitor compat" on public.competitor_compat
  for update to pipeline_worker using (true) with check (true);

-- --- Verify (the SQL editor shows only this last result) ---------------------

select check_name, ok
from (values
  ('suggestions have match_score',
     (select count(*) = 1 from information_schema.columns
       where table_schema = 'public' and table_name = 'competitor_suggestions'
         and column_name = 'match_score')),
  ('suggestions accept filtered status',
     (select pg_get_constraintdef(oid) like '%filtered%' from pg_constraint
       where conname = 'competitor_suggestions_status_check')),
  ('competitor_compat exists with RLS',
     (select relrowsecurity from pg_class where oid = 'public.competitor_compat'::regclass)),
  ('worker can write compat',
     has_table_privilege('pipeline_worker', 'public.competitor_compat', 'INSERT')
     and has_table_privilege('pipeline_worker', 'public.competitor_compat', 'UPDATE')),
  ('operator can read but not write compat',
     has_table_privilege('authenticated', 'public.competitor_compat', 'SELECT')
     and not has_table_privilege('authenticated', 'public.competitor_compat', 'INSERT')),
  ('operator can write match columns',
     has_column_privilege('authenticated', 'public.competitor_suggestions', 'match_score', 'INSERT'))
) as t(check_name, ok);
