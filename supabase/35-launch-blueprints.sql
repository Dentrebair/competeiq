-- ============================================================================
-- 35 - The Launch Blueprint (ADR-0010)
--
-- For a brand that is not selling yet, or is live and under $1M a year: how the
-- competitors it follows price, discount and stock their products, side by side, and a
-- plan for a first offer. Built from what their last check already read, so it starts no
-- scrape of its own.
--
-- Run after 34, before deploying the app and the worker. Additive, safe to run twice.
-- ============================================================================

-- The store's own category name, like "Coffee". Prices can only be compared like with like.
alter table public.product_observations add column if not exists product_type text;

create table if not exists public.blueprints (
  id                uuid primary key default gen_random_uuid(),
  brand_id          uuid not null default public.default_brand_id() references public.brands (id),
  status            text not null default 'generating' check (status in ('generating', 'ready', 'failed')),
  report            jsonb,          -- lib/blueprint/report.ts, written by the worker
  error             text,
  requested_at      timestamptz not null default now(),
  generated_at      timestamptz,
  plan              jsonb,          -- lib/blueprint/plan.ts, written by the app when asked for
  plan_at           timestamptz,
  plan_feedback     text check (plan_feedback is null or plan_feedback in ('implemented', 'not_relevant', 'drove_results')),
  plan_feedback_at  timestamptz,
  constraint blueprints_ready_has_report check (status <> 'ready' or report is not null)
);

create index if not exists blueprints_recent_idx on public.blueprints (brand_id, requested_at desc);

-- One at a time per brand, as a guarantee rather than a hope.
create unique index if not exists blueprints_one_in_flight_idx
  on public.blueprints (brand_id) where status = 'generating';

-- A worker that dies part way leaves 'generating' behind, which would block every later one.
create or replace function public.reap_stale_blueprints(max_age interval default '15 minutes') returns integer
language plpgsql security definer set search_path = '' as $$
declare
  reaped integer;
begin
  update public.blueprints
     set status = 'failed', error = 'It took too long, so it was stopped. Try again.'
   where status = 'generating' and requested_at < now() - max_age;
  get diagnostics reaped = row_count;
  return reaped;
end $$;
revoke all on function public.reap_stale_blueprints(interval) from public, anon;
grant execute on function public.reap_stale_blueprints(interval) to authenticated;

-- ----------------------------------------------------------------------------
-- What an attempt, a draft or a chat is about can now be a Blueprint
-- ----------------------------------------------------------------------------
alter table public.agent_runs add column if not exists blueprint_id uuid references public.blueprints (id) on delete set null;
alter table public.agent_runs add column if not exists purpose text;
alter table public.agent_runs drop constraint if exists agent_runs_purpose_check;
alter table public.agent_runs add constraint agent_runs_purpose_check
  check (purpose is null or purpose in ('channel_draft', 'launch_plan', 'product_groups'));

alter table public.channel_drafts alter column alert_id drop not null;
alter table public.channel_drafts add column if not exists blueprint_id uuid references public.blueprints (id) on delete cascade;
alter table public.channel_drafts drop constraint if exists channel_drafts_one_subject;
alter table public.channel_drafts add constraint channel_drafts_one_subject check (num_nonnulls(alert_id, blueprint_id) = 1);
create index if not exists channel_drafts_blueprint_idx
  on public.channel_drafts (blueprint_id, channel, created_at desc) where blueprint_id is not null;

alter table public.conversations add column if not exists blueprint_id uuid references public.blueprints (id) on delete cascade;
alter table public.conversations drop constraint if exists conversations_anchored;
alter table public.conversations add constraint conversations_anchored
  check (num_nonnulls(alert_id, digest_id, blueprint_id) >= 1);

-- ----------------------------------------------------------------------------
-- Who may do what
-- ----------------------------------------------------------------------------
alter table public.blueprints enable row level security;
revoke all on public.blueprints from anon, authenticated;

-- The app asks for a Blueprint and adds the plan. The comparison itself is the worker's.
grant select on public.blueprints to authenticated;
grant insert (status) on public.blueprints to authenticated;
grant update (plan, plan_at, plan_feedback, plan_feedback_at) on public.blueprints to authenticated;

drop policy if exists "operator reads blueprints" on public.blueprints;
create policy "operator reads blueprints" on public.blueprints for select to authenticated using (true);
drop policy if exists "operator asks for a blueprint" on public.blueprints;
create policy "operator asks for a blueprint" on public.blueprints for insert to authenticated with check (status = 'generating');
drop policy if exists "operator adds the plan" on public.blueprints;
create policy "operator adds the plan" on public.blueprints
  for update to authenticated using (status = 'ready') with check (status = 'ready');

grant select on public.blueprints to pipeline_worker;
grant update (status, report, error, generated_at) on public.blueprints to pipeline_worker;
drop policy if exists "worker reads blueprints" on public.blueprints;
create policy "worker reads blueprints" on public.blueprints for select to pipeline_worker using (true);
drop policy if exists "worker fills in blueprints" on public.blueprints;
create policy "worker fills in blueprints" on public.blueprints
  for update to pipeline_worker using (status = 'generating') with check (true);

grant insert (blueprint_id, purpose) on public.agent_runs to authenticated;
grant insert (blueprint_id) on public.channel_drafts to authenticated;
grant insert (blueprint_id) on public.conversations to authenticated;

-- The worker groups products with one AI call. It counts towards the same daily limit.
grant insert (trigger_type, blueprint_id, purpose, model, outcome, tokens_in, tokens_out, cost_usd, latency_ms)
  on public.agent_runs to pipeline_worker;
drop policy if exists "worker records blueprint runs" on public.agent_runs;
create policy "worker records blueprint runs" on public.agent_runs
  for insert to pipeline_worker with check (trigger_type = 'blueprint');

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'blueprints'
  ) then
    alter publication supabase_realtime add table public.blueprints;
  end if;
end $$;

-- ----------------------------------------------------------------------------
-- Every row should say true
-- ----------------------------------------------------------------------------
select check_name, ok
from (values
  ('worker can save product categories',
     has_column_privilege('pipeline_worker', 'public.product_observations', 'product_type', 'INSERT')),
  ('operator can ask for a blueprint but not write its comparison',
     has_column_privilege('authenticated', 'public.blueprints', 'status', 'INSERT')
     and not has_column_privilege('authenticated', 'public.blueprints', 'report', 'INSERT')
     and not has_column_privilege('authenticated', 'public.blueprints', 'report', 'UPDATE')
     and not has_column_privilege('authenticated', 'public.blueprints', 'status', 'UPDATE')),
  ('operator can save a plan and answer it',
     has_column_privilege('authenticated', 'public.blueprints', 'plan', 'UPDATE')
     and has_column_privilege('authenticated', 'public.blueprints', 'plan_feedback', 'UPDATE')),
  ('worker can fill in a blueprint but not its plan',
     has_column_privilege('pipeline_worker', 'public.blueprints', 'report', 'UPDATE')
     and not has_column_privilege('pipeline_worker', 'public.blueprints', 'plan', 'UPDATE')),
  ('worker can record what its AI call cost, and not read or change past runs',
     has_column_privilege('pipeline_worker', 'public.agent_runs', 'cost_usd', 'INSERT')
     and not has_table_privilege('pipeline_worker', 'public.agent_runs', 'SELECT')
     and not has_any_column_privilege('pipeline_worker', 'public.agent_runs', 'UPDATE')),
  ('drafts and chats can be about a blueprint',
     has_column_privilege('authenticated', 'public.channel_drafts', 'blueprint_id', 'INSERT')
     and has_column_privilege('authenticated', 'public.conversations', 'blueprint_id', 'INSERT')),
  ('RLS on, and nothing readable without a login',
     (select relrowsecurity from pg_class where oid = 'public.blueprints'::regclass)
     and not has_table_privilege('anon', 'public.blueprints', 'SELECT')),
  ('blueprints reach the browser live',
     exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'blueprints'))
) as t(check_name, ok);
