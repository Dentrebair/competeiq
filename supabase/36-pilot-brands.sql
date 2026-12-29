-- ============================================================================
-- 36 - One login per brand, for the pilot (ADR-0011)
--
-- Until now there was one brand, so every login could see every row. This gives each
-- login one brand and keeps every brand to its own rows, sets limits per brand, and
-- records what each brand's checks and AI use cost.
--
-- Run after 35, before deploying the app and the worker. Additive, safe to run twice.
-- If you ever re-run an older file, run every later one after it too, in order, ending
-- here. Brands stay apart either way, but an older file run by itself takes back
-- permissions that later ones gave.
--
-- The logins that exist now are linked to the brand that exists now. To add a pilot
-- brand afterwards, see docs/pilot-guide.md.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. What a brand may use. Changed here in the SQL editor, never by the owner.
-- ----------------------------------------------------------------------------
-- Off ends a pilot: its logins see nothing and its checks stop. Nothing is deleted.
alter table public.brands add column if not exists active boolean not null default true;
alter table public.brands add column if not exists max_competitors integer not null default 2;
-- Checks a person started: Run now, and the first check of a new competitor.
alter table public.brands add column if not exists max_checks_per_day integer not null default 4;
-- Everything an owner asks AI for. Short summaries on new alerts are recorded but not stopped.
alter table public.brands add column if not exists max_ai_usd_per_day numeric(8, 2) not null default 3;

alter table public.brands drop constraint if exists brands_limits_check;
alter table public.brands add constraint brands_limits_check
  check (max_competitors between 0 and 50 and max_checks_per_day between 0 and 200 and max_ai_usd_per_day between 0 and 100);

-- ----------------------------------------------------------------------------
-- 2. Which login belongs to which brand
-- ----------------------------------------------------------------------------
create table if not exists public.brand_members (
  -- One brand per login. A brand may have several logins.
  user_id     uuid primary key references auth.users (id) on delete cascade,
  brand_id    uuid not null references public.brands (id) on delete cascade,
  created_at  timestamptz not null default now()
);
create index if not exists brand_members_brand_idx on public.brand_members (brand_id);

alter table public.brand_members enable row level security;
revoke all on public.brand_members from anon, authenticated;

-- Only while no login is linked at all, so running this again can never hand a pilot
-- login somebody else's brand.
insert into public.brand_members (user_id, brand_id)
select u.id, (select b.id from public.brands b order by b.created_at, b.id limit 1)
  from auth.users u
 where not exists (select 1 from public.brand_members)
   and exists (select 1 from public.brands);

-- The brand of whoever is signed in. Null for a login with no brand, or a stopped one.
create or replace function public.current_brand_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select m.brand_id
    from public.brand_members m
    join public.brands b on b.id = m.brand_id and b.active
   where m.user_id = auth.uid()
$$;
revoke all on function public.current_brand_id() from public, anon, authenticated;
grant execute on function public.current_brand_id() to authenticated;

-- What a new row gets when nobody names a brand. With several brands and nobody signed in
-- there is no safe guess, so it is null and the insert fails.
create or replace function public.default_brand_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select case
    when auth.uid() is not null then public.current_brand_id()
    when (select count(*) from public.brands) = 1 then (select b.id from public.brands b)
  end
$$;
revoke all on function public.default_brand_id() from public, anon, authenticated;
grant execute on function public.default_brand_id() to authenticated, pipeline_worker;

-- ----------------------------------------------------------------------------
-- 3. The older tables learn which brand a row belongs to
-- ----------------------------------------------------------------------------
do $$
declare
  t text;
begin
  foreach t in array array['competitors', 'alerts', 'digests', 'competitor_suggestions', 'conversations'] loop
    execute format('alter table public.%I add column if not exists brand_id uuid references public.brands (id)', t);
    execute format('update public.%I set brand_id = (select b.id from public.brands b order by b.created_at, b.id limit 1) where brand_id is null', t);
    execute format('alter table public.%I alter column brand_id set default public.default_brand_id()', t);
    execute format('alter table public.%I alter column brand_id set not null', t);
    execute format('create index if not exists %I on public.%I (brand_id)', t || '_brand_idx', t);
  end loop;
end $$;

-- ----------------------------------------------------------------------------
-- 4. "Only one of these" now means one per brand
-- ----------------------------------------------------------------------------
do $$
declare
  old record;
begin
  -- By column, not by name: the oldest tables were not all created by these files.
  for old in
    select c.conrelid::regclass as tbl, c.conname
      from pg_constraint c
      join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
     where c.contype = 'u' and cardinality(c.conkey) = 1
       and (c.conrelid, a.attname) in (
         ('public.competitors'::regclass, 'domain'),
         ('public.competitor_suggestions'::regclass, 'domain'),
         ('public.brand_profile'::regclass, 'singleton'))
  loop
    execute format('alter table %s drop constraint %I', old.tbl, old.conname);
  end loop;
end $$;

create unique index if not exists competitors_brand_domain_key on public.competitors (brand_id, domain);
create unique index if not exists competitor_suggestions_brand_domain_key on public.competitor_suggestions (brand_id, domain);
create unique index if not exists brand_profile_one_per_brand_key on public.brand_profile (brand_id);

drop index if exists public.digests_one_in_flight_idx;
create unique index digests_one_in_flight_idx on public.digests (brand_id) where status = 'generating';

-- ----------------------------------------------------------------------------
-- 5. What each brand has used
-- ----------------------------------------------------------------------------
-- Kept when a competitor is deleted, so deleting one cannot hide what it cost or
-- hand back a used check.
create table if not exists public.usage_log (
  id          bigint generated always as identity primary key,
  brand_id    uuid not null default public.default_brand_id() references public.brands (id),
  kind        text not null check (kind in ('check_started', 'check_cost', 'ai')),
  purpose     text,
  model       text,
  tokens_in   integer not null default 0 check (tokens_in >= 0),
  tokens_out  integer not null default 0 check (tokens_out >= 0),
  cost_usd    numeric(10, 6) not null default 0 check (cost_usd >= 0),
  run_id      text,
  created_at  timestamptz not null default now()
);
create index if not exists usage_log_recent_idx on public.usage_log (brand_id, created_at desc);
create unique index if not exists usage_log_check_cost_key on public.usage_log (run_id) where kind = 'check_cost';

alter table public.usage_log enable row level security;
revoke all on public.usage_log from anon, authenticated;
-- No update or delete for anyone: what was spent cannot be taken back off a limit.
grant select on public.usage_log to authenticated;
grant insert (kind, purpose, model, tokens_in, tokens_out, cost_usd) on public.usage_log to authenticated;
grant insert (brand_id, kind, purpose, model, tokens_in, tokens_out, cost_usd, run_id) on public.usage_log to pipeline_worker;

drop policy if exists "operator reads usage" on public.usage_log;
create policy "operator reads usage" on public.usage_log for select to authenticated using (true);
drop policy if exists "operator records ai use" on public.usage_log;
create policy "operator records ai use" on public.usage_log for insert to authenticated with check (kind = 'ai');
drop policy if exists "worker records usage" on public.usage_log;
create policy "worker records usage" on public.usage_log
  for insert to pipeline_worker with check (kind in ('check_cost', 'ai'));

-- What the signed-in brand has spent on AI since midnight UTC, against its limit.
create or replace function public.ai_spent_today() returns numeric
language sql stable security definer set search_path = '' as $$
  select coalesce((select sum(r.cost_usd) from public.agent_runs r
                    where r.brand_id = public.current_brand_id() and r.created_at >= date_trunc('day', now(), 'UTC')), 0)
       + coalesce((select sum(u.cost_usd) from public.usage_log u
                    where u.brand_id = public.current_brand_id() and u.kind = 'ai'
                      and u.purpose is distinct from 'alert_summary'
                      and u.created_at >= date_trunc('day', now(), 'UTC')), 0)
$$;
revoke all on function public.ai_spent_today() from public, anon, authenticated;
grant execute on function public.ai_spent_today() to authenticated;

-- Take one of today's checks. False when they are used up. The brand's row is locked, so
-- two clicks at once cannot both take the last one.
create or replace function public.claim_check() returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  brand   uuid := public.current_brand_id();
  allowed integer;
  used    integer;
begin
  select b.max_checks_per_day into allowed from public.brands b where b.id = brand for update;
  if allowed is null then return false; end if;
  select count(*) into used from public.usage_log u
   where u.brand_id = brand and u.kind = 'check_started' and u.created_at >= date_trunc('day', now(), 'UTC');
  if used >= allowed then return false; end if;
  insert into public.usage_log (brand_id, kind) values (brand, 'check_started');
  return true;
end $$;
revoke all on function public.claim_check() from public, anon, authenticated;
grant execute on function public.claim_check() to authenticated;

-- The app checks the competitor limit and explains it. This is what holds when two are
-- added at once, or when somebody writes to the database with their own login. Like the
-- app's own check, it applies once the pipeline is live.
create or replace function public.enforce_competitor_limit() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  allowed integer;
begin
  if not exists (select 1 from public.pipeline_state where mode = 'live') then return new; end if;
  select b.max_competitors into allowed from public.brands b where b.id = new.brand_id for update;
  if (select count(*) from public.competitors c where c.brand_id = new.brand_id) >= allowed then
    raise exception 'competitor_limit_reached' using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke all on function public.enforce_competitor_limit() from public, anon, authenticated;
drop trigger if exists competitors_limit on public.competitors;
create trigger competitors_limit before insert on public.competitors
  for each row execute function public.enforce_competitor_limit();

-- ----------------------------------------------------------------------------
-- 6. Each brand sees and changes only its own rows
-- ----------------------------------------------------------------------------
-- Restrictive rules: they narrow whatever the older files allow, so re-running one of
-- those, or adding a new open rule by mistake, cannot open a table up again.
do $$
declare
  t         text;
  ref       record;
  mine      text := 'brand_id = (select public.current_brand_id())';
  check_sql text;
begin
  -- Rows that carry their brand.
  foreach t in array array[
    'competitors', 'alerts', 'digests', 'competitor_suggestions', 'conversations', 'brand_profile',
    'brand_rules', 'agent_runs', 'channel_drafts', 'agent_cache', 'blueprints', 'usage_log'
  ] loop
    check_sql := mine;
    -- And nothing of theirs may point at another brand's row.
    for ref in
      select a.attname as col, c.confrelid::regclass::text as parent
        from pg_constraint c
        join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
       where c.contype = 'f' and c.conrelid = format('public.%I', t)::regclass
         and a.attname in ('alert_id', 'digest_id', 'blueprint_id')
       order by a.attname
    loop
      check_sql := check_sql || format(
        ' and (%1$I is null or exists (select 1 from %2$s parent where parent.id = %1$I and parent.%3$s))',
        ref.col, ref.parent, mine);
    end loop;
    execute format('drop policy if exists "own brand only" on public.%I', t);
    execute format('create policy "own brand only" on public.%I as restrictive for all to authenticated using (%s) with check (%s)', t, mine, check_sql);
  end loop;

  -- Rows that belong to a competitor, an alert or a conversation.
  for ref in
    select * from (values
      ('signal_configs', 'competitor_id', 'competitors'),
      ('scrape_runs', 'competitor_id', 'competitors'),
      ('competitor_compat', 'competitor_id', 'competitors'),
      ('alert_analyses', 'alert_id', 'alerts'),
      ('recommendation_feedback', 'alert_id', 'alerts'),
      ('option_feedback', 'alert_id', 'alerts'),
      ('messages', 'conversation_id', 'conversations')
    ) as child(tbl, col, parent)
  loop
    check_sql := format('exists (select 1 from public.%I parent where parent.id = %I and parent.%s)', ref.parent, ref.col, mine);
    execute format('drop policy if exists "own brand only" on public.%I', ref.tbl);
    execute format('create policy "own brand only" on public.%I as restrictive for all to authenticated using (%s) with check (%s)', ref.tbl, check_sql, check_sql);
  end loop;

  execute 'drop policy if exists "own brand only" on public.brands';
  execute 'create policy "own brand only" on public.brands as restrictive for all to authenticated using (id = (select public.current_brand_id()))';
end $$;

-- These two act above the row rules, so they have to keep to the caller's brand themselves.
-- The worker has no login, and clears only what has truly timed out.
create or replace function public.reap_stale_digests(max_age interval default '15 minutes') returns integer
language plpgsql security definer set search_path = '' as $$
declare
  reaped integer;
begin
  update public.digests
     set status = 'failed', error = 'It took too long, so it was stopped. Try again.'
   where status = 'generating' and requested_at < now() - max_age
     and (auth.uid() is null or brand_id = public.current_brand_id());
  get diagnostics reaped = row_count;
  return reaped;
end $$;
revoke all on function public.reap_stale_digests(interval) from public, anon;
grant execute on function public.reap_stale_digests(interval) to authenticated, pipeline_worker;

create or replace function public.reap_stale_blueprints(max_age interval default '15 minutes') returns integer
language plpgsql security definer set search_path = '' as $$
declare
  reaped integer;
begin
  update public.blueprints
     set status = 'failed', error = 'It took too long, so it was stopped. Try again.'
   where status = 'generating' and requested_at < now() - max_age
     and brand_id = public.current_brand_id();
  get diagnostics reaped = row_count;
  return reaped;
end $$;
revoke all on function public.reap_stale_blueprints(interval) from public, anon;
grant execute on function public.reap_stale_blueprints(interval) to authenticated;

-- ----------------------------------------------------------------------------
-- 7. The worker names the brand on every row it writes
-- ----------------------------------------------------------------------------
grant select (id, active) on public.brands to pipeline_worker;
drop policy if exists "worker reads brands" on public.brands;
create policy "worker reads brands" on public.brands for select to pipeline_worker using (true);

grant insert (brand_id) on public.alerts     to pipeline_worker;
grant insert (brand_id) on public.digests    to pipeline_worker;
grant insert (brand_id) on public.agent_runs to pipeline_worker;

-- ----------------------------------------------------------------------------
-- 8. Running the pilot. SQL editor only: no login can call these.
-- ----------------------------------------------------------------------------
-- Make the login first (Authentication, then Users, then Add user), then:
--   select public.add_pilot_brand('Bean There', 'owner@example.com');
-- The same name again adds a second login to that brand.
create or replace function public.add_pilot_brand(p_name text, p_email text, p_max_competitors integer default 2) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  login uuid;
  brand uuid;
begin
  if coalesce(trim(p_name), '') = '' then raise exception 'Give the brand a name.'; end if;
  select u.id into login from auth.users u where lower(u.email) = lower(trim(p_email));
  if login is null then
    raise exception 'There is no login for %. Add it under Authentication, then Users, first.', p_email;
  end if;
  if exists (select 1 from public.brand_members m where m.user_id = login) then
    raise exception '% already belongs to a brand. A login can only belong to one.', p_email;
  end if;

  select b.id into brand from public.brands b where lower(b.name) = lower(trim(p_name));
  if brand is null then
    insert into public.brands (name, max_competitors) values (trim(p_name), p_max_competitors) returning id into brand;
  end if;
  insert into public.brand_members (user_id, brand_id) values (login, brand);
  return brand;
end $$;
revoke all on function public.add_pilot_brand(text, text, integer) from public, anon, authenticated;

-- How each brand is getting on:
--   select * from public.pilot_report();      -- the last 14 days
--   select * from public.pilot_report(30);
create or replace function public.pilot_report(p_days integer default 14)
returns table (
  brand text, active boolean, stage text, last_login timestamptz, competitors bigint,
  checks_ok bigint, checks_failed bigint, median_check_seconds numeric, check_cost_usd numeric,
  alerts bigint, ai_cost_usd numeric, drafts bigint, median_draft_seconds numeric,
  used bigint, got_results bigint, not_relevant bigint, useful_alerts bigint, unhelpful_alerts bigint
)
language sql stable security definer set search_path = '' as $$
  select b.name, b.active, p.stage,
         (select max(u.last_sign_in_at) from public.brand_members m join auth.users u on u.id = m.user_id where m.brand_id = b.id),
         (select count(*) from public.competitors c where c.brand_id = b.id),
         runs.ok, runs.failed, runs.median_seconds,
         coalesce((select sum(l.cost_usd) from public.usage_log l
                    where l.brand_id = b.id and l.kind = 'check_cost' and l.created_at >= period.start), 0),
         (select count(*) from public.alerts a where a.brand_id = b.id and a.created_at >= period.start),
         coalesce((select sum(l.cost_usd) from public.usage_log l
                    where l.brand_id = b.id and l.kind = 'ai' and l.created_at >= period.start), 0)
           + coalesce((select sum(r.cost_usd) from public.agent_runs r
                        where r.brand_id = b.id and r.created_at >= period.start), 0),
         (select count(*) from public.channel_drafts d where d.brand_id = b.id and d.created_at >= period.start),
         (select round((percentile_cont(0.5) within group (order by r.latency_ms) / 1000)::numeric, 1)
            from public.agent_runs r
           where r.brand_id = b.id and r.outcome = 'draft' and r.created_at >= period.start
             and r.purpose is distinct from 'product_groups'),
         answers.used, answers.got_results, answers.not_relevant,
         said.useful, said.unhelpful
    from public.brands b
    cross join (select now() - make_interval(days => p_days) as start) period
    left join public.brand_profile p on p.brand_id = b.id
    cross join lateral (
      select count(*) filter (where s.status = 'succeeded') as ok,
             count(*) filter (where s.status = 'failed') as failed,
             round((percentile_cont(0.5) within group (order by extract(epoch from s.completed_at - s.started_at))
                     filter (where s.status = 'succeeded'))::numeric, 1) as median_seconds
        from public.scrape_runs s join public.competitors c on c.id = s.competitor_id
       where c.brand_id = b.id and s.started_at >= period.start) runs
    cross join lateral (
      select count(*) filter (where f.feedback = 'implemented') as used,
             count(*) filter (where f.feedback = 'drove_results') as got_results,
             count(*) filter (where f.feedback = 'not_relevant') as not_relevant
        from (select d.feedback from public.channel_drafts d where d.brand_id = b.id and d.created_at >= period.start
              union all
              select bp.plan_feedback from public.blueprints bp where bp.brand_id = b.id and bp.plan_at >= period.start) f) answers
    cross join lateral (
      select count(*) filter (where f.verdict in ('useful', 'acted_on', 'drove_results')) as useful,
             count(*) filter (where f.verdict = 'not_useful') as unhelpful
        from public.recommendation_feedback f join public.alerts a on a.id = f.alert_id
       where a.brand_id = b.id and a.created_at >= period.start) said
   order by b.created_at, b.id
$$;
revoke all on function public.pilot_report(integer) from public, anon, authenticated;

-- ----------------------------------------------------------------------------
-- Every row should say true
-- ----------------------------------------------------------------------------
select check_name, ok
from (values
  ('every row belongs to a brand',
     not exists (select 1 from public.competitors where brand_id is null)
     and not exists (select 1 from public.alerts where brand_id is null)
     and not exists (select 1 from public.digests where brand_id is null)),
  ('every login belongs to a brand',
     not exists (select 1 from auth.users u where not exists (select 1 from public.brand_members m where m.user_id = u.id))
     or (select count(*) from public.brands) > 1),
  -- Every table a login can reach, so one added later cannot be forgotten.
  ('every table a login can use is limited to its brand',
     not exists (
       select 1 from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
          and c.relname <> 'pipeline_state'
          and has_any_column_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE')
          and not exists (select 1 from pg_policy p
                           where p.polrelid = c.oid and p.polname = 'own brand only' and not p.polpermissive))),
  ('two brands can follow the same competitor',
     not exists (select 1 from pg_constraint c join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
                  where c.contype = 'u' and cardinality(c.conkey) = 1 and c.conrelid = 'public.competitors'::regclass
                    and a.attname = 'domain')),
  ('an owner cannot change their own limits or brand',
     not has_any_column_privilege('authenticated', 'public.brands', 'INSERT, UPDATE')
     and not has_any_column_privilege('authenticated', 'public.brand_members', 'SELECT, INSERT, UPDATE')
     and not has_column_privilege('authenticated', 'public.competitors', 'brand_id', 'INSERT')
     and not has_column_privilege('authenticated', 'public.competitors', 'brand_id', 'UPDATE')),
  ('what was spent cannot be changed or removed',
     not has_any_column_privilege('authenticated', 'public.usage_log', 'UPDATE')
     and not has_table_privilege('authenticated', 'public.usage_log', 'DELETE')
     and not has_column_privilege('authenticated', 'public.usage_log', 'brand_id', 'INSERT')),
  ('only the SQL editor can add a brand or read the report',
     not has_function_privilege('authenticated', 'public.add_pilot_brand(text, text, integer)', 'EXECUTE')
     and not has_function_privilege('anon', 'public.add_pilot_brand(text, text, integer)', 'EXECUTE')
     and not has_function_privilege('authenticated', 'public.pilot_report(integer)', 'EXECUTE')
     and not has_function_privilege('anon', 'public.pilot_report(integer)', 'EXECUTE')),
  ('nothing here runs without a login',
     not has_function_privilege('anon', 'public.current_brand_id()', 'EXECUTE')
     and not has_function_privilege('anon', 'public.claim_check()', 'EXECUTE')
     and not has_function_privilege('anon', 'public.reap_stale_digests(interval)', 'EXECUTE')
     and not has_table_privilege('anon', 'public.usage_log', 'SELECT')),
  ('the worker can name the brand on what it writes',
     has_column_privilege('pipeline_worker', 'public.alerts', 'brand_id', 'INSERT')
     and has_column_privilege('pipeline_worker', 'public.digests', 'brand_id', 'INSERT')
     and has_column_privilege('pipeline_worker', 'public.agent_runs', 'brand_id', 'INSERT')
     and has_column_privilege('pipeline_worker', 'public.usage_log', 'cost_usd', 'INSERT')
     and has_column_privilege('pipeline_worker', 'public.brands', 'active', 'SELECT'))
) as t(check_name, ok);
