-- 34: Channel drafts (ADR-0009).
--
-- Run after 33 and before deploying the app and worker.
--
--   brand_rules     the owner's own rules, in their words, given to every model call
--   agent_runs      one row per attempt at a draft: what it looked up, what the checks
--                   rejected, what it cost and how long it took. Also what the daily
--                   spending limit is counted from
--   channel_drafts  the drafts that passed the checks, and what the owner did with them
--   agent_cache     competitor pages (a day) and channel research (a month), so the same
--                   thing is not fetched or paid for twice
--
-- The app writes all four as the signed-in operator. The worker only reads brand_rules.
-- Every table carries a brand_id. Additive and idempotent.

create or replace function public.is_sales_channel(value text) returns boolean
language sql immutable set search_path = '' as $$
  select value in ('meta_ads', 'email_sms_klaviyo', 'google_shopping', 'organic_ig_tiktok_creators',
                   'tiktok_ads_shop', 'seo', 'youtube')
$$;

-- --- The owner's rules -------------------------------------------------------

create table if not exists public.brand_rules (
  id          uuid primary key default gen_random_uuid(),
  brand_id    uuid not null default public.default_brand_id() references public.brands (id),
  -- Null applies everywhere.
  channel     text check (channel is null or public.is_sales_channel(channel)),
  rule_text   text not null check (char_length(btrim(rule_text)) between 3 and 300),
  created_at  timestamptz not null default now()
);

-- --- One row per attempt -----------------------------------------------------

create table if not exists public.agent_runs (
  trace_id         uuid primary key default gen_random_uuid(),
  brand_id         uuid not null default public.default_brand_id() references public.brands (id),
  trigger_type     text not null check (trigger_type in ('alert', 'blueprint')),
  alert_id         bigint references public.alerts (id) on delete set null,
  channel          text check (channel is null or public.is_sales_channel(channel)),
  model            text not null,
  outcome          text not null check (outcome in ('draft', 'fallback', 'error', 'cancelled')),
  tools_called     jsonb not null default '[]'::jsonb,
  repair_attempts  integer not null default 0,
  -- What the checks rejected, in words. Kept for a draft that was fixed too.
  guardrail_fails  jsonb not null default '[]'::jsonb,
  tokens_in        integer not null default 0,
  tokens_out       integer not null default 0,
  cost_usd         numeric(10, 6) not null default 0 check (cost_usd >= 0),
  latency_ms       integer not null default 0,
  created_at       timestamptz not null default now()
);

create index if not exists agent_runs_recent_idx on public.agent_runs (brand_id, created_at desc);

-- --- The drafts --------------------------------------------------------------

create table if not exists public.channel_drafts (
  id           uuid primary key default gen_random_uuid(),
  trace_id     uuid not null references public.agent_runs (trace_id),
  brand_id     uuid not null default public.default_brand_id() references public.brands (id),
  alert_id     bigint not null references public.alerts (id) on delete cascade,
  -- What the alert was about, so a later draft can look back at similar ones.
  event        text,
  channel      text not null check (public.is_sales_channel(channel)),
  draft        jsonb not null,
  feedback     text check (feedback is null or feedback in ('implemented', 'not_relevant', 'drove_results')),
  feedback_at  timestamptz,
  created_at   timestamptz not null default now()
);

create index if not exists channel_drafts_alert_idx on public.channel_drafts (alert_id, channel, created_at desc);
create index if not exists channel_drafts_feedback_idx on public.channel_drafts (brand_id, feedback_at desc)
  where feedback is not null;

-- --- Things already looked up ------------------------------------------------

create table if not exists public.agent_cache (
  brand_id    uuid not null default public.default_brand_id() references public.brands (id),
  key         text not null,
  value       text not null,
  expires_at  timestamptz not null,
  primary key (brand_id, key)
);

-- --- Access ------------------------------------------------------------------

alter table public.brand_rules    enable row level security;
alter table public.agent_runs     enable row level security;
alter table public.channel_drafts enable row level security;
alter table public.agent_cache    enable row level security;

revoke all on public.brand_rules, public.agent_runs, public.channel_drafts, public.agent_cache from anon, authenticated;

grant select, delete on public.brand_rules to authenticated;
grant insert (channel, rule_text) on public.brand_rules to authenticated;

-- No update or delete: a run's cost cannot be taken back off the daily limit.
grant select on public.agent_runs to authenticated;
grant insert (trigger_type, alert_id, channel, model, outcome, tools_called, repair_attempts, guardrail_fails,
              tokens_in, tokens_out, cost_usd, latency_ms) on public.agent_runs to authenticated;

grant select on public.channel_drafts to authenticated;
grant insert (trace_id, alert_id, event, channel, draft) on public.channel_drafts to authenticated;
grant update (feedback, feedback_at) on public.channel_drafts to authenticated;

grant select, delete on public.agent_cache to authenticated;
-- The key is updatable too: supabase-js lists it in DO UPDATE SET (see 24).
grant insert (key, value, expires_at), update (key, value, expires_at) on public.agent_cache to authenticated;

grant select on public.brand_rules to pipeline_worker;

do $$
declare
  t text;
begin
  foreach t in array array['brand_rules', 'agent_runs', 'channel_drafts', 'agent_cache'] loop
    execute format('drop policy if exists "operator uses %1$s" on public.%1$I', t);
    execute format('create policy "operator uses %1$s" on public.%1$I for all to authenticated using (true) with check (true)', t);
  end loop;
end $$;

drop policy if exists "worker reads brand rules" on public.brand_rules;
create policy "worker reads brand rules" on public.brand_rules
  for select to pipeline_worker using (true);

-- --- Verify (the SQL editor shows only this last result) ---------------------

select check_name, ok
from (values
  ('operator can add and remove rules but not reassign them',
     has_column_privilege('authenticated', 'public.brand_rules', 'rule_text', 'INSERT')
     and has_table_privilege('authenticated', 'public.brand_rules', 'DELETE')
     and not has_column_privilege('authenticated', 'public.brand_rules', 'brand_id', 'INSERT')),
  ('worker reads rules and cannot write them',
     has_table_privilege('pipeline_worker', 'public.brand_rules', 'SELECT')
     and not has_table_privilege('pipeline_worker', 'public.brand_rules', 'INSERT')),
  ('runs are recorded once and never changed',
     has_column_privilege('authenticated', 'public.agent_runs', 'cost_usd', 'INSERT')
     and not has_any_column_privilege('authenticated', 'public.agent_runs', 'UPDATE')
     and not has_table_privilege('authenticated', 'public.agent_runs', 'DELETE')),
  ('operator can answer a draft but not rewrite it',
     has_column_privilege('authenticated', 'public.channel_drafts', 'feedback', 'UPDATE')
     and not has_column_privilege('authenticated', 'public.channel_drafts', 'draft', 'UPDATE')),
  ('operator can use the cache',
     has_column_privilege('authenticated', 'public.agent_cache', 'key', 'UPDATE')
     and has_table_privilege('authenticated', 'public.agent_cache', 'DELETE')),
  ('RLS on for the new tables',
     (select bool_and(relrowsecurity) from pg_class where oid in (
       'public.brand_rules'::regclass, 'public.agent_runs'::regclass,
       'public.channel_drafts'::regclass, 'public.agent_cache'::regclass))),
  ('nothing here is readable without a login',
     not has_table_privilege('anon', 'public.brand_rules', 'SELECT')
     and not has_table_privilege('anon', 'public.agent_runs', 'SELECT')
     and not has_table_privilege('anon', 'public.channel_drafts', 'SELECT')
     and not has_table_privilege('anon', 'public.agent_cache', 'SELECT'))
) as t(check_name, ok);
