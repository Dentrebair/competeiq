-- ============================================================================
-- REAL-LEAD — what the owner says about their own business
--
-- Run AFTER 30, and BEFORE deploying the app that uses it. Additive and
-- idempotent.
--
-- The answers that decide what good advice looks like: how far along the business
-- is, whether it discounts, what matters for the next 90 days, where it sells and
-- which products matter most. All of it is the owner's own choice (app-owned), and
-- none of it is guessed from their site.
--
-- Everything is empty until the owner answers. Once a stage is set, the answers it
-- needs must be there too: lib/merchant-profile.ts explains a gap in words, and
-- these checks are the backstop.
-- ============================================================================

alter table public.brand_profile
  add column if not exists brand_id uuid not null default public.default_brand_id() references public.brands (id);

alter table public.brand_profile add column if not exists stage           text;
alter table public.brand_profile add column if not exists target_niche    text;
alter table public.brand_profile add column if not exists pricing_posture text;
alter table public.brand_profile add column if not exists priority_90d    text;
alter table public.brand_profile add column if not exists active_channels text[] not null default '{}';
-- [{ title, handle, price, category, margin_tier }]
alter table public.brand_profile add column if not exists hero_products   jsonb  not null default '[]'::jsonb;

alter table public.brand_profile drop constraint if exists brand_profile_stage_check;
alter table public.brand_profile add constraint brand_profile_stage_check
  check (stage is null or stage in ('early_prelaunch', 'early_live', 'growth'));

alter table public.brand_profile drop constraint if exists brand_profile_posture_check;
alter table public.brand_profile add constraint brand_profile_posture_check
  check (pricing_posture is null or pricing_posture in ('never_discount', 'bundle_preferred', 'competitive_match'));

-- Each stage has its own goals: nothing to defend before launch, nothing to validate at scale.
alter table public.brand_profile drop constraint if exists brand_profile_priority_check;
alter table public.brand_profile add constraint brand_profile_priority_check check (
  priority_90d is null
  or (priority_90d in ('validate_offer', 'position_catalog') and stage in ('early_prelaunch', 'early_live'))
  or (priority_90d in ('protect_margin', 'defend_roas', 'grow_subscriptions', 'clear_overstock') and stage in ('early_live', 'growth'))
);

-- Only a business that is not selling yet can be without a store address.
alter table public.brand_profile drop constraint if exists brand_profile_stage_answers_check;
alter table public.brand_profile add constraint brand_profile_stage_answers_check check (
  stage is null
  or (
    pricing_posture is not null
    and priority_90d is not null
    and case stage when 'early_prelaunch' then target_niche is not null else url is not null end
  )
);

alter table public.brand_profile drop constraint if exists brand_profile_channels_check;
alter table public.brand_profile add constraint brand_profile_channels_check check (
  active_channels <@ array['meta_ads', 'email_sms_klaviyo', 'google_shopping', 'organic_ig_tiktok_creators',
                           'tiktok_ads_shop', 'seo', 'youtube']
);

alter table public.brand_profile drop constraint if exists brand_profile_hero_products_check;
alter table public.brand_profile add constraint brand_profile_hero_products_check check (
  case when jsonb_typeof(hero_products) = 'array' then jsonb_array_length(hero_products) <= 10 else false end
);

grant insert (stage, target_niche, pricing_posture, priority_90d, active_channels, hero_products)
  on public.brand_profile to authenticated;
grant update (stage, target_niche, pricing_posture, priority_90d, active_channels, hero_products)
  on public.brand_profile to authenticated;

-- --- Verify (the SQL editor shows only this last result) ---------------------

select check_name, ok
from (values
  ('operator can save the new answers',
     has_column_privilege('authenticated', 'public.brand_profile', 'stage', 'INSERT')
     and has_column_privilege('authenticated', 'public.brand_profile', 'pricing_posture', 'UPDATE')
     and has_column_privilege('authenticated', 'public.brand_profile', 'hero_products', 'UPDATE')),
  ('operator cannot move the profile to another brand',
     not has_column_privilege('authenticated', 'public.brand_profile', 'brand_id', 'UPDATE')),
  ('worker can read the new answers',
     has_column_privilege('pipeline_worker', 'public.brand_profile', 'stage', 'SELECT')),
  ('worker still cannot write the profile',
     not has_table_privilege('pipeline_worker', 'public.brand_profile', 'UPDATE')),
  ('every profile belongs to a brand',
     not exists (select 1 from public.brand_profile where brand_id is null))
) as t(check_name, ok);
