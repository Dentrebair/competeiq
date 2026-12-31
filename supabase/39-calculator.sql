-- ============================================================================
-- REAL-LEAD: opening the profit calculator counts as using an alert
--
-- Additive and idempotent. Run after 38. Nothing breaks before it is run: opening the
-- calculator from an alert is just not noted, so nobody is asked about it a day later.
--
-- What a product costs and how low its owner will go need no change here. They are kept with
-- the product in brand_profile.hero_products, which only that brand's login and the worker can
-- read. How often a competitor runs sales is counted from product_observations (30).
-- ============================================================================

alter table public.alert_follow_ups drop constraint if exists alert_follow_ups_first_action_check;
alter table public.alert_follow_ups add constraint alert_follow_ups_first_action_check
  check (first_action in ('copy_draft', 'open_channel', 'rival_link', 'ad_link', 'open_calculator'));

-- ---------------------------------------------------------------------------
-- Checks. Every row should say true.
-- ---------------------------------------------------------------------------
select check_name, ok
from (values
  ('opening the calculator can be noted',
     exists (select 1 from pg_constraint c
              where c.conrelid = 'public.alert_follow_ups'::regclass
                and c.conname = 'alert_follow_ups_first_action_check'
                and pg_get_constraintdef(c.oid) like '%open_calculator%')),
  ('the worker can read earlier prices, to tell a regular sale from a first one',
     has_table_privilege('pipeline_worker', 'public.product_observations', 'SELECT')),
  ('no other brand can read what your products cost',
     (select c.relrowsecurity from pg_class c where c.oid = 'public.brand_profile'::regclass)
     and not has_any_column_privilege('anon', 'public.brand_profile', 'SELECT'))
) as t(check_name, ok);
