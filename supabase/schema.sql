-- MJ Music — Supabase schema. Run once in Supabase Dashboard → SQL Editor.
-- Stores ONLY: account profile, taste profile, library (playlists/favorites/
-- history). No audio, no downloads. RLS on every table; the client only ever
-- holds the public anon key. NEVER put the service_role key in the app.

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null default '',
  name text not null default '',
  country text not null default 'global',
  avatar_url text not null default '',
  role text not null default 'user' check (role in ('user','admin')),
  banned boolean not null default false,
  ban_reason text not null default '',
  banned_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.libraries (
  user_id uuid primary key references auth.users(id) on delete cascade,
  playlists jsonb not null default '[]'::jsonb,
  favorites jsonb not null default '[]'::jsonb,
  history jsonb not null default '[]'::jsonb,
  taste jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

create table if not exists public.app_config (
  id int primary key check (id = 1),
  announcement text not null default '',
  flags jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);
insert into public.app_config (id) values (1) on conflict (id) do nothing;

alter table public.profiles enable row level security;
alter table public.libraries enable row level security;
alter table public.app_config enable row level security;

alter table public.profiles add column if not exists banned boolean not null default false;
alter table public.profiles add column if not exists ban_reason text not null default '';
alter table public.profiles add column if not exists banned_at timestamptz;

-- Admin check without RLS recursion (security definer).
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and not banned);
$$;
create or replace function public.is_banned()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and banned);
$$;

-- profiles: own row full access (except role), admin reads/updates all.
drop policy if exists profiles_own on public.profiles;
create policy profiles_own on public.profiles
  for select using (auth.uid() = id or public.is_admin());
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (auth.uid() = id or public.is_admin())
  with check (public.is_admin() or (auth.uid() = id and not public.is_banned()));

-- Protected profile fields (role/banned/ban_reason/banned_at) are
-- enforced by a BEFORE UPDATE trigger, NOT by a self-referencing
-- subquery inside the RLS policy: `role = (select role from
-- public.profiles ...)` inside profiles_update_own re-enters RLS
-- on the same table and can raise infinite-recursion errors for
-- ordinary users. The trigger reads OLD directly (no RLS), and
-- is_admin()/is_banned() are SECURITY DEFINER.
create or replace function public.protect_profile_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- Dashboard/service contexts (no auth.uid()) and admins may
  -- change protected fields; ordinary users silently keep OLD.
  if auth.uid() is not null and not public.is_admin() then
    new.role := old.role;
    new.banned := old.banned;
    new.ban_reason := old.ban_reason;
    new.banned_at := old.banned_at;
  end if;
  return new;
end;
$$;
drop trigger if exists profiles_protect_fields on public.profiles;
create trigger profiles_protect_fields
  before update on public.profiles
  for each row execute function public.protect_profile_fields();
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert with check (auth.uid() = id and role = 'user' and not banned);

-- libraries: own row only; admin may read for the dashboard, never write.
drop policy if exists libraries_own on public.libraries;
create policy libraries_own on public.libraries
  for select using (auth.uid() = user_id or public.is_admin());
drop policy if exists libraries_write_own on public.libraries;
create policy libraries_write_own on public.libraries
  for insert with check (auth.uid() = user_id and not public.is_banned());
drop policy if exists libraries_update_own on public.libraries;
create policy libraries_update_own on public.libraries
  for update using (auth.uid() = user_id and not public.is_banned()) with check (auth.uid() = user_id and not public.is_banned());
drop policy if exists libraries_delete_own on public.libraries;
create policy libraries_delete_own on public.libraries
  for delete using (auth.uid() = user_id and not public.is_banned());

-- app_config: anyone may read (announcement), only admin writes.
drop policy if exists app_config_read on public.app_config;
create policy app_config_read on public.app_config for select using (true);
drop policy if exists app_config_admin_write on public.app_config;
create policy app_config_admin_write on public.app_config
  for all using (public.is_admin()) with check (public.is_admin());

-- Auto-create a profile row on signup (email + Google), from user metadata.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, name, country, avatar_url)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(new.raw_user_meta_data->>'name', new.raw_user_meta_data->>'full_name', ''),
    coalesce(new.raw_user_meta_data->>'country', 'global'),
    coalesce(new.raw_user_meta_data->>'avatar_url', new.raw_user_meta_data->>'picture', '')
  )
  on conflict (id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Avatars bucket (public read; write only inside your own folder).
insert into storage.buckets (id, name, public)
values ('avatars', 'avatars', true)
on conflict (id) do nothing;

drop policy if exists avatars_read on storage.objects;
create policy avatars_read on storage.objects
  for select using (bucket_id = 'avatars');
drop policy if exists avatars_write_own on storage.objects;
create policy avatars_write_own on storage.objects
  for insert with check (
    bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_banned()
  );
drop policy if exists avatars_update_own on storage.objects;
create policy avatars_update_own on storage.objects
  for update using (
    bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_banned()
  ) with check (
    bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_banned()
  );
drop policy if exists avatars_delete_own on storage.objects;
create policy avatars_delete_own on storage.objects
  for delete using (
    bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_banned()
  );

-- ============================================================
-- MAKE YOURSELF ADMIN (after you sign up once in the app):
--   update public.profiles set role = 'admin'
--   where email = 'YOUR-EMAIL@example.com';
-- ============================================================

-- MJ Music — signed-in devices (Admin only) + secure account deletion.
-- Run once in Supabase Dashboard → SQL Editor, AFTER schema.sql and
-- collab.sql. Idempotent: safe to re-run.
--
-- Security model:
-- - The client only ever holds the anon key + the user's own JWT.
--   There is NO service_role key in the client, repo or app bundle.
-- - user_devices: a signed-in user may INSERT/UPDATE only their own
--   device rows; only an Admin (profiles.role='admin') may SELECT.
--   Users cannot read device rows back — not even their own.
-- - Account deletion is a two-step proof: (1) the signed-in user
--   creates a short-lived deletion request, (2) Supabase emails a
--   single-use, expiring confirmation (magic) link; clicking it
--   creates a FRESH session whose JWT iat is after the request.
--   delete_my_account() refuses to run unless that fresh-session
--   proof exists, so a stolen old session cannot delete the account.
--   The RPC is security definer (owned by postgres) and deletes the
--   auth user; FK cascades remove profile/library/devices/requests/
--   owned shared playlists/memberships. Avatar files and tracks the
--   user added to other people's shared playlists are removed first.

create extension if not exists pgcrypto;

-- ---------- signed-in devices ----------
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
create index if not exists user_devices_last_seen_idx
  on public.user_devices (user_id, last_seen_at desc);

alter table public.user_devices enable row level security;

drop policy if exists user_devices_admin_read on public.user_devices;
create policy user_devices_admin_read on public.user_devices
  for select using (public.is_admin());
drop policy if exists user_devices_insert_own on public.user_devices;
create policy user_devices_insert_own on public.user_devices
  for insert with check (auth.uid() = user_id and not public.is_banned());
drop policy if exists user_devices_update_own on public.user_devices;
create policy user_devices_update_own on public.user_devices
  for update using (auth.uid() = user_id and not public.is_banned()) with check (auth.uid() = user_id and not public.is_banned());
-- No delete policy for users; rows cascade away with the account.

-- ---------- account deletion requests ----------
create table if not exists public.account_deletion_requests (
  user_id uuid primary key references auth.users(id) on delete cascade,
  requested_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '30 minutes')
);
alter table public.account_deletion_requests enable row level security;
-- No direct table access at all: only the RPCs below (security
-- definer) touch it, so a client cannot forge or extend a request.

-- Step 1: signed-in user asks for deletion. Creates/refreshes the
-- 30-minute window; the app then asks Supabase Auth to email the
-- single-use confirmation link to the account address.
create or replace function public.request_account_deletion()
returns timestamptz
language plpgsql security definer set search_path = public as $$
declare
  exp timestamptz := now() + interval '30 minutes';
begin
  if auth.uid() is null then
    raise exception 'signed-out';
  end if;
  insert into public.account_deletion_requests (user_id, requested_at, expires_at)
  values (auth.uid(), now(), exp)
  on conflict (user_id) do update
    set requested_at = now(), expires_at = exp;
  return exp;
end;
$$;

-- Step 2: after clicking the emailed link (fresh session) and
-- confirming in the app, delete everything. Single-use: the request
-- row and the auth user are gone in the same transaction.
create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := auth.uid();
  req public.account_deletion_requests;
  issued_at bigint;
begin
  if uid is null then
    raise exception 'signed-out';
  end if;
  select * into req from public.account_deletion_requests where user_id = uid;
  if not found then
    raise exception 'deletion-not-requested';
  end if;
  if req.expires_at <= now() then
    delete from public.account_deletion_requests where user_id = uid;
    raise exception 'deletion-link-expired';
  end if;
  -- Fresh-session proof: the emailed link was clicked AFTER the
  -- request was made, so this session's JWT was issued after it.
  -- A pre-existing (or stolen) session fails here.
  issued_at := nullif(auth.jwt() ->> 'iat', '')::bigint;
  if issued_at is null
     or to_timestamp(issued_at) <= req.requested_at then
    raise exception 'deletion-confirmation-required';
  end if;

  -- Avatar files (storage rows; the public objects they point to).
  delete from storage.objects
   where bucket_id = 'avatars'
     and (storage.foldername(name))[1] = uid::text;
  -- Tracks this user added to shared playlists (owned playlists and
  -- memberships cascade from auth.users below).
  delete from public.shared_playlist_tracks where added_by = uid;
  -- Auth user: cascades profiles, libraries, user_devices,
  -- account_deletion_requests, shared_playlists (owned),
  -- shared_playlist_members, identities and sessions.
  delete from auth.users where id = uid;
end;
$$;

revoke all on function public.request_account_deletion() from public, anon;
revoke all on function public.delete_my_account() from public, anon;
grant execute on function public.request_account_deletion() to authenticated;
grant execute on function public.delete_my_account() to authenticated;
