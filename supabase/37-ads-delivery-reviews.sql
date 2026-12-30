-- ============================================================================
-- REAL-LEAD: ad checks, email and Slack alerts, check-ins and review briefs (PRD v2.2)
--
-- Additive and idempotent. Run after 36, and before deploying the app and worker that use it.
--
--   competitors.facebook_page_url  where a competitor's ads are looked up. Optional.
--   brands                         three new limits. Ad checks are on (10 a month), stock
--                                  counts and review briefs are off until you raise them.
--   ad_checks                      one look at a competitor's Meta ads a day. Worker only.
--   brand_delivery                 where a brand wants its alerts sent. Off until chosen.
--   deliveries                     every message sent, so none is sent twice.
--   alert_follow_ups               the first thing an owner did with an alert, and when
--                                  they were asked how it went.
--   review_briefs                  what a competitor's unhappy customers complain about.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------------
alter table public.competitors add column if not exists facebook_page_url text;
alter table public.competitors drop constraint if exists competitors_facebook_page_check;
alter table public.competitors add constraint competitors_facebook_page_check
  check (facebook_page_url is null or facebook_page_url ~ '^https://www\.facebook\.com/[A-Za-z0-9._%/?=&-]{2,200}$');
grant insert (facebook_page_url), update (facebook_page_url) on public.competitors to authenticated;

alter table public.brands add column if not exists max_ad_checks_per_month integer not null default 10;
alter table public.brands add column if not exists max_review_briefs_per_month integer not null default 0;
alter table public.brands add column if not exists show_stock_counts boolean not null default false;
alter table public.brands drop constraint if exists brands_paid_checks_check;
alter table public.brands add constraint brands_paid_checks_check
  check (max_ad_checks_per_month between 0 and 500 and max_review_briefs_per_month between 0 and 100);
grant select (name, show_stock_counts, max_review_briefs_per_month) on public.brands to pipeline_worker;

-- How many units a store shows, for the few that do. Null when it does not say.
alter table public.product_observations add column if not exists units_left integer check (units_left >= 0);

-- Two more kinds of entry: a paid check that was started, which is what a monthly limit counts.
-- Kept here, not counted from the checks themselves, so deleting a competitor hands none back.
alter table public.usage_log drop constraint if exists usage_log_kind_check;
alter table public.usage_log add constraint usage_log_kind_check
  check (kind in ('check_started', 'check_cost', 'ai', 'ad_check', 'review_brief'));

-- ---------------------------------------------------------------------------
-- 2. Ad checks. The browser never reads these: what was found goes on the alert.
-- ---------------------------------------------------------------------------
create table if not exists public.ad_checks (
  id             uuid primary key default gen_random_uuid(),
  brand_id       uuid not null references public.brands (id),
  competitor_id  uuid not null references public.competitors (id) on delete cascade,
  checked_on     date not null default (now() at time zone 'utc')::date,
  status         text not null default 'running' check (status in ('running', 'done', 'failed')),
  -- Why there is no answer, in the words of lib/ads/match.ts.
  reason         text,
  page_url       text,
  run_id         text,
  ads            jsonb not null default '[]'::jsonb,
  -- False when the library may hold more ads than were read.
  complete       boolean not null default false,
  created_at     timestamptz not null default now(),
  unique (competitor_id, checked_on)
);
alter table public.ad_checks enable row level security;
revoke all on public.ad_checks from anon, authenticated;
grant select on public.ad_checks to pipeline_worker;
grant update (status, reason, page_url, run_id, ads, complete) on public.ad_checks to pipeline_worker;
drop policy if exists "worker reads ad checks" on public.ad_checks;
create policy "worker reads ad checks" on public.ad_checks for select to pipeline_worker using (true);
drop policy if exists "worker updates ad checks" on public.ad_checks;
create policy "worker updates ad checks" on public.ad_checks for update to pipeline_worker using (true) with check (true);

-- Take today's ad check for a competitor, if there is one to take. The brand is locked while
-- it counts, so two checks finishing together cannot both take the last one.
create or replace function public.claim_ad_check(p_competitor uuid)
returns table (check_id uuid, outcome text)
language plpgsql security definer set search_path = '' as $$
declare
  brand   uuid;
  allowed integer;
  today   date := (now() at time zone 'utc')::date;
begin
  select c.brand_id into brand from public.competitors c where c.id = p_competitor;
  select b.max_ad_checks_per_month into allowed from public.brands b where b.id = brand and b.active for update;
  if coalesce(allowed, 0) = 0 then
    return query select null::uuid, 'off'; return;
  end if;
  return query select a.id, 'saved' from public.ad_checks a where a.competitor_id = p_competitor and a.checked_on = today;
  if found then return; end if;
  if (select count(*) from public.usage_log u
       where u.brand_id = brand and u.kind = 'ad_check' and u.created_at >= date_trunc('month', now(), 'UTC')) >= allowed then
    return query select null::uuid, 'limit'; return;
  end if;
  insert into public.usage_log (brand_id, kind) values (brand, 'ad_check');
  return query insert into public.ad_checks (brand_id, competitor_id, checked_on)
    values (brand, p_competitor, today) returning id, 'claimed';
end $$;
revoke all on function public.claim_ad_check(uuid) from public, anon, authenticated;
grant execute on function public.claim_ad_check(uuid) to pipeline_worker;

-- ---------------------------------------------------------------------------
-- 3. Where alerts are sent
-- ---------------------------------------------------------------------------
create table if not exists public.brand_delivery (
  brand_id         uuid primary key default public.default_brand_id() references public.brands (id) on delete cascade,
  email            text,
  email_on         boolean not null default false,
  -- Anyone holding this address can post to the owner's Slack, so it is never read back.
  slack_webhook    text check (slack_webhook ~ '^https://hooks\.slack\.com/services/[A-Za-z0-9]+/[A-Za-z0-9]+/[A-Za-z0-9]+$'),
  slack_connected  boolean generated always as (slack_webhook is not null) stored,
  weekly_on        boolean not null default true,
  updated_at       timestamptz not null default now()
);

-- Emails only ever go to the address of the login that switched them on. Taken from the login
-- itself, so nobody can point another person's inbox at this.
create or replace function public.delivery_uses_own_email() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and (new.email_on or new.email is null) then
    new.email := (select u.email from auth.users u where u.id = auth.uid());
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.delivery_uses_own_email() from public, anon, authenticated;
drop trigger if exists brand_delivery_own_email on public.brand_delivery;
create trigger brand_delivery_own_email before insert or update on public.brand_delivery
  for each row execute function public.delivery_uses_own_email();

alter table public.brand_delivery enable row level security;
revoke all on public.brand_delivery from anon, authenticated;
grant select (brand_id, email, email_on, slack_connected, weekly_on, updated_at) on public.brand_delivery to authenticated;
grant insert (email_on, slack_webhook, weekly_on), update (email_on, slack_webhook, weekly_on) on public.brand_delivery to authenticated;
grant select on public.brand_delivery to pipeline_worker;
drop policy if exists "operator manages delivery" on public.brand_delivery;
create policy "operator manages delivery" on public.brand_delivery for all to authenticated using (true) with check (true);
drop policy if exists "worker reads delivery" on public.brand_delivery;
create policy "worker reads delivery" on public.brand_delivery for select to pipeline_worker using (true);

create table if not exists public.deliveries (
  id          uuid primary key default gen_random_uuid(),
  brand_id    uuid not null references public.brands (id) on delete cascade,
  channel     text not null check (channel in ('email', 'slack')),
  kind        text not null check (kind in ('alert', 'check_in', 'weekly', 'test')),
  alert_id    bigint references public.alerts (id) on delete set null,
  -- One message per brand, channel and key, however often the job runs.
  dedupe_key  text not null,
  status      text not null default 'sending' check (status in ('sending', 'sent', 'failed')),
  error       text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (brand_id, channel, dedupe_key)
);
create index if not exists deliveries_recent_idx on public.deliveries (brand_id, created_at desc);
alter table public.deliveries enable row level security;
revoke all on public.deliveries from anon, authenticated;
grant select on public.deliveries to authenticated;
grant select, insert on public.deliveries to pipeline_worker;
grant update (status, error, updated_at) on public.deliveries to pipeline_worker;
drop policy if exists "operator reads deliveries" on public.deliveries;
create policy "operator reads deliveries" on public.deliveries for select to authenticated using (true);
drop policy if exists "worker manages deliveries" on public.deliveries;
create policy "worker manages deliveries" on public.deliveries for all to pipeline_worker using (true) with check (true);

-- ---------------------------------------------------------------------------
-- 4. What an owner did with an alert, and asking how it went
-- ---------------------------------------------------------------------------
create table if not exists public.alert_follow_ups (
  alert_id         bigint primary key references public.alerts (id) on delete cascade,
  brand_id         uuid not null default public.default_brand_id() references public.brands (id) on delete cascade,
  -- Something they chose to do. Opening an email is never recorded: mail apps fake it.
  first_action     text not null check (first_action in ('copy_draft', 'open_channel', 'rival_link', 'ad_link')),
  source           text not null default 'app' check (source in ('app', 'email', 'slack')),
  first_action_at  timestamptz not null default now(),
  -- The draft they copied, so the answer teaches the next one.
  draft_id         uuid references public.channel_drafts (id) on delete set null,
  asked_at         timestamptz
);
create index if not exists alert_follow_ups_due_idx on public.alert_follow_ups (first_action_at) where asked_at is null;
alter table public.alert_follow_ups enable row level security;
revoke all on public.alert_follow_ups from anon, authenticated;
grant select on public.alert_follow_ups to authenticated;
grant insert (alert_id, first_action, draft_id), update (draft_id) on public.alert_follow_ups to authenticated;
grant select on public.alert_follow_ups to pipeline_worker;
grant insert (alert_id, brand_id, first_action, source), update (asked_at) on public.alert_follow_ups to pipeline_worker;
drop policy if exists "operator records actions" on public.alert_follow_ups;
create policy "operator records actions" on public.alert_follow_ups for all to authenticated using (true) with check (true);
drop policy if exists "worker manages follow ups" on public.alert_follow_ups;
create policy "worker manages follow ups" on public.alert_follow_ups for all to pipeline_worker using (true) with check (true);

-- Two more answers. "No time" says nothing about the advice, so it is never held against it.
alter table public.recommendation_feedback drop constraint if exists recommendation_feedback_verdict_check;
alter table public.recommendation_feedback add constraint recommendation_feedback_verdict_check
  check (verdict in ('useful', 'not_useful', 'acted_on', 'no_time', 'drove_results', 'no_results'));
alter table public.channel_drafts drop constraint if exists channel_drafts_feedback_check;
alter table public.channel_drafts add constraint channel_drafts_feedback_check
  check (feedback is null or feedback in ('implemented', 'no_time', 'not_relevant', 'drove_results'));
alter table public.blueprints drop constraint if exists blueprints_plan_feedback_check;
alter table public.blueprints add constraint blueprints_plan_feedback_check
  check (plan_feedback is null or plan_feedback in ('implemented', 'no_time', 'not_relevant', 'drove_results'));

-- The worker writes an answer given from an email or Slack link. Columns only, never the table.
grant select (alert_id, verdict, reason, created_at, updated_at), insert (alert_id, verdict, reason), update (alert_id, verdict, reason)
  on public.recommendation_feedback to pipeline_worker;
drop policy if exists "worker records answers" on public.recommendation_feedback;
create policy "worker records answers" on public.recommendation_feedback for all to pipeline_worker using (true) with check (true);

-- An answer about an alert is also an answer about the draft they copied from it. It never
-- replaces one they gave on the draft itself, and never reaches another brand's draft.
create or replace function public.answer_reaches_draft() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  said text := case
    when new.verdict = 'acted_on' then 'implemented'
    when new.verdict in ('no_time', 'drove_results') then new.verdict
    when new.verdict = 'not_useful' and new.reason = 'not_relevant' then 'not_relevant'
  end;
begin
  if said is null then return new; end if;
  update public.channel_drafts d
     set feedback = said, feedback_at = now()
    from public.alert_follow_ups f
   where f.alert_id = new.alert_id and d.id = f.draft_id and d.alert_id = f.alert_id and d.brand_id = f.brand_id
     and (d.feedback is null or d.feedback = 'no_time' or (d.feedback = 'implemented' and said = 'drove_results'));
  return new;
end $$;
revoke all on function public.answer_reaches_draft() from public, anon, authenticated;
drop trigger if exists recommendation_feedback_reaches_draft on public.recommendation_feedback;
create trigger recommendation_feedback_reaches_draft after insert or update on public.recommendation_feedback
  for each row execute function public.answer_reaches_draft();

-- ---------------------------------------------------------------------------
-- 5. Review briefs. Off until a brand's limit is raised.
-- ---------------------------------------------------------------------------
create table if not exists public.review_briefs (
  id             uuid primary key default gen_random_uuid(),
  brand_id       uuid not null references public.brands (id) on delete cascade,
  competitor_id  uuid not null references public.competitors (id) on delete cascade,
  status         text not null default 'generating' check (status in ('generating', 'ready', 'failed')),
  brief          jsonb,
  error          text,
  run_id         text,
  requested_at   timestamptz not null default now(),
  generated_at   timestamptz
);
create index if not exists review_briefs_recent_idx on public.review_briefs (competitor_id, requested_at desc);
create unique index if not exists review_briefs_one_in_flight_idx on public.review_briefs (competitor_id) where status = 'generating';
alter table public.review_briefs enable row level security;
revoke all on public.review_briefs from anon, authenticated;
grant select on public.review_briefs to authenticated, pipeline_worker;
grant update (status, brief, error, run_id, generated_at) on public.review_briefs to pipeline_worker;
drop policy if exists "operator reads review briefs" on public.review_briefs;
create policy "operator reads review briefs" on public.review_briefs for select to authenticated using (true);
drop policy if exists "worker reads review briefs" on public.review_briefs;
create policy "worker reads review briefs" on public.review_briefs for select to pipeline_worker using (true);
drop policy if exists "worker writes review briefs" on public.review_briefs;
create policy "worker writes review briefs" on public.review_briefs
  for update to pipeline_worker using (status = 'generating') with check (true);

-- Ask for a brief: by an owner about their own competitor, or by the worker once a month.
-- A brief is good for 30 days, so asking again before then returns the one there is.
create or replace function public.request_review_brief(p_competitor uuid)
returns table (brief_id uuid, outcome text)
language plpgsql security definer set search_path = '' as $$
declare
  brand   uuid;
  allowed integer;
begin
  select c.brand_id into brand from public.competitors c
   where c.id = p_competitor and (auth.uid() is null or c.brand_id = public.current_brand_id());
  if brand is null then return query select null::uuid, 'unknown'; return; end if;
  select b.max_review_briefs_per_month into allowed from public.brands b where b.id = brand and b.active for update;
  if coalesce(allowed, 0) = 0 then return query select null::uuid, 'off'; return; end if;

  update public.review_briefs r set status = 'failed', error = 'It took too long, so it was stopped. Try again.'
   where r.competitor_id = p_competitor and r.status = 'generating' and r.requested_at < now() - interval '15 minutes';
  return query select r.id, 'saved' from public.review_briefs r
    where r.competitor_id = p_competitor and (r.status = 'generating' or (r.status = 'ready' and r.requested_at > now() - interval '30 days'))
    order by r.requested_at desc limit 1;
  if found then return; end if;

  if (select count(*) from public.usage_log u
       where u.brand_id = brand and u.kind = 'review_brief' and u.created_at >= date_trunc('month', now(), 'UTC')) >= allowed then
    return query select null::uuid, 'limit'; return;
  end if;
  insert into public.usage_log (brand_id, kind) values (brand, 'review_brief');
  return query insert into public.review_briefs (brand_id, competitor_id) values (brand, p_competitor) returning id, 'claimed';
end $$;
revoke all on function public.request_review_brief(uuid) from public, anon;
grant execute on function public.request_review_brief(uuid) to authenticated, pipeline_worker;

-- ---------------------------------------------------------------------------
-- 6. Each login reaches its own brand's rows only (see 36)
-- ---------------------------------------------------------------------------
do $$
declare
  mine text := 'brand_id = (select public.current_brand_id())';
  item record;
begin
  for item in
    select * from (values
      ('brand_delivery', null, null),
      ('deliveries', null, null),
      ('alert_follow_ups', 'alert_id', 'alerts'),
      ('review_briefs', 'competitor_id', 'competitors')
    ) as t(tbl, col, parent)
  loop
    execute format('drop policy if exists "own brand only" on public.%I', item.tbl);
    execute format(
      'create policy "own brand only" on public.%I as restrictive for all to authenticated using (%s) with check (%s)',
      item.tbl, mine,
      mine || case when item.col is null then '' else format(
        ' and exists (select 1 from public.%I parent where parent.id = %I and parent.%s)', item.parent, item.col, mine) end);
  end loop;
end $$;

do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'review_briefs') then
    alter publication supabase_realtime add table public.review_briefs;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 7. The pilot's main question: how many alerts were acted on within 48 hours?
-- ---------------------------------------------------------------------------
-- When an owner acted is taken from the first thing they did with the alert. Being asked a
-- day later and answering then would otherwise make a quick owner look slow.
create or replace function public.pilot_action_report(p_days integer default 14)
returns table (
  brand text, alerts_sent bigint, acted_within_48h bigint, acted_pct numeric,
  acted bigint, no_time bigint, not_relevant bigint, got_results bigint, not_answered bigint,
  messages_failed bigint, ad_checks bigint, ad_check_cost_usd numeric
)
language sql stable security definer set search_path = '' as $$
  select b.name, count(s.alert_id), count(*) filter (where s.quick),
         round(100.0 * count(*) filter (where s.quick) / nullif(count(s.alert_id), 0), 0),
         count(*) filter (where s.verdict in ('acted_on', 'drove_results', 'no_results')),
         count(*) filter (where s.verdict = 'no_time'),
         count(*) filter (where s.verdict = 'not_useful'),
         count(*) filter (where s.verdict = 'drove_results'),
         count(*) filter (where s.alert_id is not null and s.verdict is null),
         (select count(*) from public.deliveries d where d.brand_id = b.id and d.status = 'failed' and d.created_at >= period.start),
         (select count(*) from public.usage_log u where u.brand_id = b.id and u.kind = 'ad_check' and u.created_at >= period.start),
         coalesce((select sum(u.cost_usd) from public.usage_log u
                    where u.brand_id = b.id and u.kind = 'check_cost' and u.purpose = 'meta_ads' and u.created_at >= period.start), 0)
    from public.brands b
    cross join (select now() - make_interval(days => p_days) as start) period
    left join lateral (
      select sent.alert_id, f.verdict,
             coalesce(f.verdict in ('acted_on', 'drove_results', 'no_results')
               and coalesce(a.first_action_at, f.created_at) <= sent.at + interval '48 hours', false) as quick
        from (select d.alert_id, min(d.created_at) as at from public.deliveries d
               where d.brand_id = b.id and d.kind = 'alert' and d.status = 'sent' and d.alert_id is not null and d.created_at >= period.start
               group by d.alert_id) sent
        left join public.recommendation_feedback f on f.alert_id = sent.alert_id
        left join public.alert_follow_ups a on a.alert_id = sent.alert_id) s on true
   group by b.id, b.name, b.created_at, period.start
   order by b.created_at, b.id
$$;
revoke all on function public.pilot_action_report(integer) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 8. Checks. Every row should say true.
-- ---------------------------------------------------------------------------
select check_name, ok
from (values
  ('every table a login can use is limited to its brand',
     not exists (
       select 1 from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
          and c.relname <> 'pipeline_state'
          and has_any_column_privilege('authenticated', c.oid, 'SELECT, INSERT, UPDATE')
          and not exists (select 1 from pg_policy p
                           where p.polrelid = c.oid and p.polname = 'own brand only' and not p.polpermissive))),
  ('nobody can read a Slack address back',
     not has_column_privilege('authenticated', 'public.brand_delivery', 'slack_webhook', 'SELECT')
     and not has_any_column_privilege('anon', 'public.brand_delivery', 'SELECT, INSERT, UPDATE')),
  ('an owner cannot choose where emails go',
     not has_column_privilege('authenticated', 'public.brand_delivery', 'email', 'INSERT')
     and not has_column_privilege('authenticated', 'public.brand_delivery', 'email', 'UPDATE')),
  ('an owner cannot change their own limits',
     not has_any_column_privilege('authenticated', 'public.brands', 'INSERT, UPDATE')),
  ('ad checks stay with the worker',
     not has_any_column_privilege('authenticated', 'public.ad_checks', 'SELECT, INSERT, UPDATE')
     and not has_function_privilege('authenticated', 'public.claim_ad_check(uuid)', 'EXECUTE')
     and has_function_privilege('pipeline_worker', 'public.claim_ad_check(uuid)', 'EXECUTE')),
  ('nothing here runs without a login',
     not has_function_privilege('anon', 'public.request_review_brief(uuid)', 'EXECUTE')
     and not has_function_privilege('anon', 'public.pilot_action_report(integer)', 'EXECUTE')
     and not has_function_privilege('authenticated', 'public.pilot_action_report(integer)', 'EXECUTE')),
  ('the worker can send, and record what came of it',
     has_column_privilege('pipeline_worker', 'public.brand_delivery', 'slack_webhook', 'SELECT')
     and has_table_privilege('pipeline_worker', 'public.deliveries', 'INSERT')
     and has_column_privilege('pipeline_worker', 'public.alert_follow_ups', 'asked_at', 'UPDATE')
     and has_column_privilege('pipeline_worker', 'public.recommendation_feedback', 'verdict', 'UPDATE')
     and has_column_privilege('pipeline_worker', 'public.review_briefs', 'brief', 'UPDATE'))
) as t(check_name, ok);
