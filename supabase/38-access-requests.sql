-- ============================================================================
-- REAL-LEAD: people who ask for access on the public homepage
--
-- Additive and idempotent. Run after 37, and before sharing the homepage. Until then its form
-- says it could not send, and nothing else changes.
--
--   access_requests   who asked, and for which store. Nobody can read it but you, in the
--                     SQL editor: select * from public.access_requests order by created_at desc;
--   request_access()  the only way in. It adds a row and never says what is already there.
-- ============================================================================

create table if not exists public.access_requests (
  id          bigint generated always as identity primary key,
  email       text not null check (char_length(email) <= 254 and email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
  store       text check (char_length(store) <= 200),
  created_at  timestamptz not null default now()
);
create unique index if not exists access_requests_email_idx on public.access_requests (lower(email));
create index if not exists access_requests_created_idx on public.access_requests (created_at);

alter table public.access_requests enable row level security;
revoke all on public.access_requests from public, anon, authenticated, pipeline_worker, pipeline_intake;

-- Anybody on the internet can call this, so it can only ever add, and only so many a day.
-- Asking twice keeps the first request, and answers the same: whether an address is
-- already on the list is nobody else's business. False means today's room is used up.
create or replace function public.request_access(p_email text, p_store text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if (select count(*) from public.access_requests r where r.created_at > now() - interval '1 day') >= 200 then
    return false;
  end if;
  insert into public.access_requests (email, store)
  values (btrim(p_email), nullif(btrim(p_store), ''))
  on conflict do nothing;
  return true;
end $$;
revoke all on function public.request_access(text, text) from public;
grant execute on function public.request_access(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- Checks. Every row should say true.
-- ---------------------------------------------------------------------------
select check_name, ok
from (values
  ('a visitor can ask for access',
     has_function_privilege('anon', 'public.request_access(text, text)', 'EXECUTE')),
  ('nobody can read who asked',
     not has_any_column_privilege('anon', 'public.access_requests', 'SELECT, INSERT, UPDATE')
     and not has_any_column_privilege('authenticated', 'public.access_requests', 'SELECT, INSERT, UPDATE')
     and (select c.relrowsecurity from pg_class c where c.oid = 'public.access_requests'::regclass))
) as t(check_name, ok);
