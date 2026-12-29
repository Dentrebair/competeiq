-- 33: Growth alerts (ADR-0008).
--
-- Run after 32 and before deploying the app and worker.
--
--   alerts               what kind of move it was, the measurements behind it, which of
--                        the owner's main products it touches, and where the suggested
--                        move happens
--   competitor_products  the regular price, how much of the product is sold out, and
--                        since when it has been missing
--   digests              the worker may start a briefing itself. It does so once a day,
--                        only while a competitor has automatic checks on, and only when
--                        something important changed
--   recommendation_feedback  one more answer: the move worked
--
-- Additive and idempotent.

-- --- What happened -----------------------------------------------------------

alter table public.alerts add column if not exists event           text;
alter table public.alerts add column if not exists facts           jsonb not null default '{}'::jsonb;
-- The exact name of one of the owner's main products (brand_profile.hero_products), or null.
alter table public.alerts add column if not exists matched_product text;
-- 'store', or one of brand_profile.active_channels.
alter table public.alerts add column if not exists move_channel    text;

alter table public.alerts drop constraint if exists alerts_event_check;
alter table public.alerts add constraint alerts_event_check check (event is null or event in (
  'sold_out', 'partly_sold_out', 'back_in_stock', 'promotion', 'price_rise', 'price_cut',
  'price_cut_held', 'launch', 'removal', 'first_check'
));

grant insert (event, facts, matched_product, move_channel) on public.alerts to pipeline_worker;

-- The rules look back over one competitor's recent alerts on every check.
create index if not exists alerts_event_recent_idx on public.alerts (event, created_at desc);

-- --- The Baseline ------------------------------------------------------------

alter table public.competitor_products add column if not exists last_regular_price numeric;
alter table public.competitor_products add column if not exists last_sold_out_pct  numeric;
alter table public.competitor_products add column if not exists missing_since      timestamptz;

-- --- Briefings the worker starts ---------------------------------------------

grant insert (status) on public.digests to pipeline_worker;

drop policy if exists "worker starts digests" on public.digests;
create policy "worker starts digests" on public.digests
  for insert to pipeline_worker with check (status = 'generating');

grant execute on function public.reap_stale_digests(interval) to pipeline_worker;

-- --- Feedback ----------------------------------------------------------------

alter table public.recommendation_feedback drop constraint if exists recommendation_feedback_verdict_check;
alter table public.recommendation_feedback add constraint recommendation_feedback_verdict_check
  check (verdict in ('useful', 'not_useful', 'acted_on', 'drove_results'));

-- --- Verify (the SQL editor shows only this last result) ---------------------

select check_name, ok
from (values
  ('worker can record what happened',
     has_column_privilege('pipeline_worker', 'public.alerts', 'event', 'INSERT')
     and has_column_privilege('pipeline_worker', 'public.alerts', 'facts', 'INSERT')
     and has_column_privilege('pipeline_worker', 'public.alerts', 'matched_product', 'INSERT')
     and has_column_privilege('pipeline_worker', 'public.alerts', 'move_channel', 'INSERT')),
  ('operator cannot change what happened',
     not has_column_privilege('authenticated', 'public.alerts', 'event', 'UPDATE')
     and not has_column_privilege('authenticated', 'public.alerts', 'matched_product', 'UPDATE')),
  ('worker can maintain the new Baseline columns',
     has_column_privilege('pipeline_worker', 'public.competitor_products', 'last_regular_price', 'UPDATE')
     and has_column_privilege('pipeline_worker', 'public.competitor_products', 'missing_since', 'UPDATE')),
  ('worker can start a briefing but not write a finished one directly',
     has_column_privilege('pipeline_worker', 'public.digests', 'status', 'INSERT')
     and not has_column_privilege('pipeline_worker', 'public.digests', 'headline', 'INSERT')),
  ('worker can clear a stuck briefing',
     has_function_privilege('pipeline_worker', 'public.reap_stale_digests(interval)', 'EXECUTE'))
) as t(check_name, ok);
