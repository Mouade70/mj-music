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
  for insert with check (auth.uid() = user_id);
drop policy if exists user_devices_update_own on public.user_devices;
create policy user_devices_update_own on public.user_devices
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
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
