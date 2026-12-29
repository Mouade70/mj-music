-- MJ Music — collaborative / shared playlists.
-- Run once in Supabase Dashboard → SQL Editor, AFTER supabase/schema.sql
-- (it reuses auth.users + public.is_admin() from there).
--
-- Model: a shared playlist has one owner and members (owner/editor).
-- Anyone signed in who knows the invite code can join as editor through
-- the join_shared_playlist() RPC — the code itself is never readable by
-- non-members (RLS hides the row), so it cannot be enumerated.
-- Only track metadata is stored (title/artist/album/cover/duration and
-- the source id needed to re-resolve a stream). No audio, no stream URLs,
-- no downloads. RLS on every table; the client holds only the anon key.

create extension if not exists pgcrypto;

create table if not exists public.shared_playlists (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  invite_code text not null unique
    check (invite_code ~ '^[A-Z0-9]{6,12}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.shared_playlist_members (
  playlist_id uuid not null
    references public.shared_playlists(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null default 'editor' check (role in ('owner', 'editor')),
  joined_at timestamptz not null default now(),
  primary key (playlist_id, user_id)
);

create table if not exists public.shared_playlist_tracks (
  id uuid primary key default gen_random_uuid(),
  playlist_id uuid not null
    references public.shared_playlists(id) on delete cascade,
  -- App track id, e.g. 'saavn:BeXBcbVK' / 'audius:abc'. Metadata only:
  -- streams are re-resolved on the listener's device at play time.
  track_id text not null check (char_length(track_id) between 1 and 200),
  source text not null default 'saavn' check (source in ('saavn', 'audius')),
  source_id text not null default '',
  title text not null check (char_length(title) between 1 and 300),
  artist text not null default '',
  album text not null default '',
  cover text not null default '',
  duration int not null default 0 check (duration >= 0),
  added_by uuid references auth.users(id) on delete set null,
  added_at timestamptz not null default now(),
  unique (playlist_id, track_id)
);

create index if not exists shared_members_user_idx
  on public.shared_playlist_members (user_id);
create index if not exists shared_tracks_playlist_idx
  on public.shared_playlist_tracks (playlist_id, added_at);

alter table public.shared_playlists enable row level security;
alter table public.shared_playlist_members enable row level security;
alter table public.shared_playlist_tracks enable row level security;

-- Membership checks without RLS recursion (security definer, like is_admin).
create or replace function public.is_shared_member(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.shared_playlist_members
    where playlist_id = pid and user_id = auth.uid()
  );
$$;

create or replace function public.is_shared_owner(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.shared_playlists
    where id = pid and owner_id = auth.uid()
  );
$$;

-- shared_playlists: members (and the owner, before their member row
-- exists) read; owner creates/renames/rotates the code/deletes.
drop policy if exists shared_playlists_select on public.shared_playlists;
create policy shared_playlists_select on public.shared_playlists
  for select using (owner_id = auth.uid() or public.is_shared_member(id));
drop policy if exists shared_playlists_insert on public.shared_playlists;
create policy shared_playlists_insert on public.shared_playlists
  for insert with check (owner_id = auth.uid());
drop policy if exists shared_playlists_update on public.shared_playlists;
create policy shared_playlists_update on public.shared_playlists
  for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists shared_playlists_delete on public.shared_playlists;
create policy shared_playlists_delete on public.shared_playlists
  for delete using (owner_id = auth.uid());

-- members: co-members see each other; the owner adds their own owner row
-- at creation; everyone else joins ONLY via the invite-code RPC below.
-- A member may leave; the owner may remove editors (not the owner row).
drop policy if exists shared_members_select on public.shared_playlist_members;
create policy shared_members_select on public.shared_playlist_members
  for select using (public.is_shared_member(playlist_id));
drop policy if exists shared_members_insert_owner on public.shared_playlist_members;
create policy shared_members_insert_owner on public.shared_playlist_members
  for insert with check (
    user_id = auth.uid() and role = 'owner' and public.is_shared_owner(playlist_id)
  );
drop policy if exists shared_members_delete on public.shared_playlist_members;
create policy shared_members_delete on public.shared_playlist_members
  for delete using (
    (user_id = auth.uid() and role <> 'owner')
    or (public.is_shared_owner(playlist_id) and role <> 'owner')
  );

-- tracks: members read and add (as themselves); the adder or the owner
-- removes. No update policy: metadata rows are immutable once added.
drop policy if exists shared_tracks_select on public.shared_playlist_tracks;
create policy shared_tracks_select on public.shared_playlist_tracks
  for select using (public.is_shared_member(playlist_id));
drop policy if exists shared_tracks_insert on public.shared_playlist_tracks;
create policy shared_tracks_insert on public.shared_playlist_tracks
  for insert with check (
    public.is_shared_member(playlist_id) and added_by = auth.uid()
  );
drop policy if exists shared_tracks_delete on public.shared_playlist_tracks;
create policy shared_tracks_delete on public.shared_playlist_tracks
  for delete using (
    public.is_shared_owner(playlist_id) or added_by = auth.uid()
  );

-- Join by invite code. Security definer so a non-member can resolve the
-- code without being able to read (or enumerate) playlist rows.
-- Returns the playlist the caller now belongs to; raises on a bad code.
create or replace function public.join_shared_playlist(code text)
returns public.shared_playlists
language plpgsql security definer set search_path = public as $$
declare
  pl public.shared_playlists;
begin
  if auth.uid() is null then
    raise exception 'signed-out';
  end if;
  select * into pl from public.shared_playlists
    where invite_code = upper(btrim(code));
  if not found then
    raise exception 'invite-not-found';
  end if;
  insert into public.shared_playlist_members (playlist_id, user_id, role)
  values (
    pl.id, auth.uid(),
    case when pl.owner_id = auth.uid() then 'owner' else 'editor' end
  )
  on conflict (playlist_id, user_id) do nothing;
  return pl;
end;
$$;

revoke all on function public.join_shared_playlist(text) from public, anon;
grant execute on function public.join_shared_playlist(text) to authenticated;

-- Keep updated_at honest on rename / code rotation.
create or replace function public.touch_shared_playlist()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists shared_playlists_touch on public.shared_playlists;
create trigger shared_playlists_touch
  before update on public.shared_playlists
  for each row execute function public.touch_shared_playlist();
