-- ============================================================================
-- REAL-LEAD — the owner chooses which products to monitor
--
-- Run AFTER 29, and BEFORE deploying the app and worker that use it. Additive
-- and idempotent.
--
-- 1. competitors.scope_*      what the owner chose (app-owned desired state):
--                             a number of products, the whole store, or specific ones.
-- 2. scrape_runs.scope        the choice a run was started with, so a change made
--                             while a run is in flight cannot be mixed into it.
-- 3. competitor_products      which products belong to the current choice, plus the
--                             last discount seen (so an ongoing sale is reported once)
--                             and the publish date (so an old product read for the
--                             first time is not mistaken for a launch).
-- 4. brands                   one row today. Every new table carries a brand_id so
--                             several brands can share the app later.
-- 5. product_observations     what each run read about each product, sizes included.
--
-- Existing competitors keep what they do today: the 5 newest products.
-- ============================================================================

-- --- 1. The owner's choice ---------------------------------------------------

alter table public.competitors add column if not exists scope_mode    text    not null default 'count';
alter table public.competitors add column if not exists scope_limit   integer default 5;
alter table public.competitors add column if not exists scope_handles text[]  not null default '{}';
alter table public.competitors add column if not exists scope_version integer not null default 1;

alter table public.competitors drop constraint if exists competitors_scope_check;
alter table public.competitors add constraint competitors_scope_check check (
  case scope_mode
    when 'count'       then scope_limit is not null and scope_limit between 1 and 500
    when 'whole_store' then true
    when 'specific'    then cardinality(scope_handles) between 1 and 25
    else false
  end
);

-- Saving a choice, even the same number again, means "pick the products afresh".
-- The version is what the worker compares, and the app has no grant to write it.
create or replace function public.bump_scope_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.scope_version := old.scope_version + 1;
  return new;
end $$;

drop trigger if exists competitors_scope_version on public.competitors;
create trigger competitors_scope_version
  before update of scope_mode, scope_limit, scope_handles on public.competitors
  for each row execute function public.bump_scope_version();

grant insert (scope_mode, scope_limit, scope_handles) on public.competitors to authenticated;
grant update (scope_mode, scope_limit, scope_handles) on public.competitors to authenticated;

-- --- 2. The choice a run was started with ------------------------------------

alter table public.scrape_runs add column if not exists scope jsonb;

-- --- 3. The Baseline -----------------------------------------------------------

alter table public.competitor_products add column if not exists scope_version     integer;
alter table public.competitor_products add column if not exists last_discount_pct numeric;
alter table public.competitor_products add column if not exists published_at      timestamptz;

-- --- 4. Brands -----------------------------------------------------------------

create table if not exists public.brands (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  created_at  timestamptz not null default now()
);

insert into public.brands (name)
select coalesce((select nullif(name, '') from public.brand_profile limit 1), 'My brand')
where not exists (select 1 from public.brands);

-- The only brand, until there is a login per brand. Security definer so a role that
-- cannot read brands can still take the default.
create or replace function public.default_brand_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.brands order by created_at, id limit 1
$$;

revoke all on function public.default_brand_id() from public, anon;
grant execute on function public.default_brand_id() to authenticated, pipeline_worker;

alter table public.brands enable row level security;
revoke all on public.brands from anon, authenticated;
grant select on public.brands to authenticated;

drop policy if exists "operator reads brands" on public.brands;
create policy "operator reads brands" on public.brands
  for select to authenticated using (true);

-- --- 5. What each run read -----------------------------------------------------

create table if not exists public.product_observations (
  id                bigint generated always as identity primary key,
  brand_id          uuid not null default public.default_brand_id() references public.brands (id),
  competitor_id     uuid not null references public.competitors (id) on delete cascade,
  run_id            text not null,
  product_handle    text not null,
  product_title     text,
  currency          text,
  price_min         numeric,
  price_max         numeric,
  compare_at_price  numeric,
  discount_pct      numeric,
  in_stock          boolean,
  -- One entry per size or colour: id, title, sku, price, compare_at, available, options.
  variants          jsonb not null default '[]'::jsonb,
  published_at      timestamptz,
  observed_at       timestamptz not null default now(),
  constraint product_observations_run_product_key unique (run_id, product_handle)
);

create index if not exists product_observations_history_idx
  on public.product_observations (competitor_id, product_handle, observed_at desc);

alter table public.product_observations enable row level security;
revoke all on public.product_observations from anon, authenticated;
grant select, insert on public.product_observations to pipeline_worker;

drop policy if exists "worker reads product observations" on public.product_observations;
create policy "worker reads product observations" on public.product_observations
  for select to pipeline_worker using (true);
drop policy if exists "worker records product observations" on public.product_observations;
create policy "worker records product observations" on public.product_observations
  for insert to pipeline_worker with check (true);

-- --- Verify (the SQL editor shows only this last result) ---------------------

select check_name, ok
from (values
  ('operator can choose what to monitor',
     has_column_privilege('authenticated', 'public.competitors', 'scope_mode', 'INSERT')
     and has_column_privilege('authenticated', 'public.competitors', 'scope_limit', 'UPDATE')
     and has_column_privilege('authenticated', 'public.competitors', 'scope_handles', 'UPDATE')),
  ('operator cannot write the scope version',
     not has_column_privilege('authenticated', 'public.competitors', 'scope_version', 'UPDATE')),
  ('worker can record a run''s scope',
     has_column_privilege('pipeline_worker', 'public.scrape_runs', 'scope', 'INSERT')),
  ('worker can maintain the new Baseline columns',
     has_column_privilege('pipeline_worker', 'public.competitor_products', 'scope_version', 'UPDATE')
     and has_column_privilege('pipeline_worker', 'public.competitor_products', 'last_discount_pct', 'UPDATE')),
  ('there is a brand to attach rows to', public.default_brand_id() is not null),
  ('RLS on for the new tables',
     (select bool_and(relrowsecurity) from pg_class
       where oid in ('public.brands'::regclass, 'public.product_observations'::regclass))),
  ('worker can record observations',
     has_table_privilege('pipeline_worker', 'public.product_observations', 'INSERT')),
  ('browser reads neither observations nor, without a login, brands',
     not has_table_privilege('authenticated', 'public.product_observations', 'SELECT')
     and not has_table_privilege('anon', 'public.product_observations', 'SELECT')
     and not has_table_privilege('anon', 'public.brands', 'SELECT'))
) as t(check_name, ok);
