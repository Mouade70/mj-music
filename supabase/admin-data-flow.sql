-- MJ Music — Admin data flow fix. Run once in Supabase Dashboard →
-- SQL Editor (project mj-music), after schema.sql. Idempotent:
-- safe to re-run. The client already works without this (insert+
-- update device writes, heavy-count fallback); this makes the admin
-- list light and repairs accounts whose profile row never appeared.
--
-- Fixes:
-- 1. ip_country / last_seen_at / last_platform columns (Admin IP
--    country, device platform, last use). Only the country CODE is
--    stored, never the IP address itself.
-- 2. Profile rows backfilled for auth users the signup trigger
--    missed (they were invisible in Admin / "new account glitch"),
--    and the trigger re-installed so new signups always get a row
--    with their chosen name/country from signup metadata.
-- 3. admin_library_counts(): playlist/favorite/history counts +
--    taste strength per user WITHOUT the client downloading every
--    user's full library JSON just to read array lengths.

-- ---------- 1. admin info columns ----------
alter table public.profiles add column if not exists ip_country text not null default '';
alter table public.profiles add column if not exists last_seen_at timestamptz;
alter table public.profiles add column if not exists last_platform text not null default ''
  check (char_length(last_platform) <= 40);

create table if not exists public.user_devices (
  user_id uuid not null references auth.users(id) on delete cascade,
  device_id uuid not null,
  device_type text not null default 'desktop'
    check (device_type in ('phone', 'tablet', 'laptop', 'desktop')),
  model text not null default '' check (char_length(model) <= 80),
  os text not null default '' check (char_length(os) <= 40),
  browser text not null default '' check (char_length(browser) <= 40),
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, device_id)
);
alter table public.user_devices add column if not exists ip_country text not null default '';
alter table public.user_devices add column if not exists platform text not null default ''
  check (char_length(platform) <= 40);
alter table public.user_devices enable row level security;
-- Own-row insert/update; Admin-only select. (The client writes with
-- INSERT then UPDATE on conflict, which these policies allow; an
-- upsert would additionally need a SELECT policy for non-admins.)
drop policy if exists user_devices_admin_read on public.user_devices;
create policy user_devices_admin_read on public.user_devices
  for select using (public.is_admin());
drop policy if exists user_devices_insert_own on public.user_devices;
create policy user_devices_insert_own on public.user_devices
  for insert with check (auth.uid() = user_id and not public.is_banned());
drop policy if exists user_devices_update_own on public.user_devices;
create policy user_devices_update_own on public.user_devices
  for update using (auth.uid() = user_id and not public.is_banned())
  with check (auth.uid() = user_id and not public.is_banned());

create index if not exists profiles_created_at_idx
  on public.profiles (created_at desc);
create index if not exists user_devices_last_seen_idx
  on public.user_devices (user_id, last_seen_at desc);

-- ---------- 2. profile trigger + backfill ----------
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name, country, avatar_url)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name', ''),
    coalesce(nullif(new.raw_user_meta_data->>'country', ''), 'global'),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture', '')
  )
  on conflict (id) do update set
    email = case when public.profiles.email = '' then excluded.email else public.profiles.email end,
    name = case when public.profiles.name = '' then excluded.name else public.profiles.name end,
    country = case when public.profiles.country in ('', 'global') then excluded.country else public.profiles.country end,
    avatar_url = case when public.profiles.avatar_url = '' then excluded.avatar_url else public.profiles.avatar_url end;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Accounts created while the trigger was missing: give them the
-- profile row Admin lists, from their signup metadata.
insert into public.profiles (id, email, name, country, avatar_url, created_at)
select
  u.id,
  coalesce(u.email, ''),
  coalesce(u.raw_user_meta_data->>'name', u.raw_user_meta_data->>'full_name', ''),
  coalesce(nullif(u.raw_user_meta_data->>'country', ''), 'global'),
  coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture', ''),
  u.created_at
from auth.users u
left join public.profiles p on p.id = u.id
where p.id is null
on conflict (id) do nothing;

-- ---------- 3. light library counts for Admin ----------
create or replace function public.admin_library_counts()
returns table (
  user_id uuid,
  playlist_count int,
  favorite_count int,
  history_count int,
  taste_strength numeric
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'admin-only';
  end if;
  return query
  select
    l.user_id,
    case when jsonb_typeof(l.playlists) = 'array' then jsonb_array_length(l.playlists) else 0 end,
    case when jsonb_typeof(l.favorites) = 'array' then jsonb_array_length(l.favorites) else 0 end,
    case when jsonb_typeof(l.history) = 'array' then jsonb_array_length(l.history) else 0 end,
    case when (l.taste->>'strength') ~ '^-?[0-9]+(\.[0-9]+)?$'
      then (l.taste->>'strength')::numeric else 0 end
  from public.libraries l;
end;
$$;
revoke all on function public.admin_library_counts() from public, anon;
grant execute on function public.admin_library_counts() to authenticated;
