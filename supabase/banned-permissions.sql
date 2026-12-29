-- MJ Music — banned-account DB permissions. Run once in Supabase SQL
-- Editor AFTER schema.sql, collab.sql and devices-account-deletion.sql.
-- Idempotent: safe to re-run.
--
-- Audit finding: banning only blocked profile/library writes. A banned
-- user with a valid JWT could still delete their library row, create /
-- join / edit shared playlists, write device rows, upload/replace
-- avatars, and a banned ADMIN kept admin rights (including unbanning
-- themselves). This file closes every write path at the DB layer; the
-- app ban screen is UX, RLS is the enforcement.
-- Banned users may still: read their own profile (ban screen), read
-- app_config, and delete their account (a right, not a privilege).

-- is_admin() must exclude banned admins.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and not banned
  );
$$;
create or replace function public.is_banned()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid() and banned);
$$;
revoke all on function public.is_admin() from public, anon;
revoke all on function public.is_banned() from public, anon;
grant execute on function public.is_admin() to authenticated;
grant execute on function public.is_banned() to authenticated;

-- Protected fields: only a non-banned admin (or dashboard/service
-- context with no auth.uid()) may change role/banned/ban_reason/banned_at.
create or replace function public.protect_profile_fields()
returns trigger language plpgsql security definer set search_path = public as $$
begin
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

-- profiles / libraries
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (auth.uid() = id or public.is_admin())
  with check (public.is_admin() or (auth.uid() = id and not public.is_banned()));
drop policy if exists profiles_insert_own on public.profiles;
create policy profiles_insert_own on public.profiles
  for insert with check (auth.uid() = id and role = 'user' and not banned);
drop policy if exists libraries_write_own on public.libraries;
create policy libraries_write_own on public.libraries
  for insert with check (auth.uid() = user_id and not public.is_banned());
drop policy if exists libraries_update_own on public.libraries;
create policy libraries_update_own on public.libraries
  for update using (auth.uid() = user_id and not public.is_banned())
  with check (auth.uid() = user_id and not public.is_banned());
drop policy if exists libraries_delete_own on public.libraries;
create policy libraries_delete_own on public.libraries
  for delete using (auth.uid() = user_id and not public.is_banned());

-- app_config: admin write already flows through is_admin() (now
-- banned-excluding); restate it so this file is self-contained.
drop policy if exists app_config_admin_write on public.app_config;
create policy app_config_admin_write on public.app_config
  for all using (public.is_admin()) with check (public.is_admin());

-- avatars storage: no upload/replace/delete while banned.
drop policy if exists avatars_write_own on storage.objects;
create policy avatars_write_own on storage.objects
  for insert with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_banned()
  );
drop policy if exists avatars_update_own on storage.objects;
create policy avatars_update_own on storage.objects
  for update using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_banned()
  ) with check (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_banned()
  );
drop policy if exists avatars_delete_own on storage.objects;
create policy avatars_delete_own on storage.objects
  for delete using (
    bucket_id = 'avatars'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not public.is_banned()
  );

-- shared playlists (collab.sql tables; guarded so this file also runs
-- on projects where collab.sql has not been applied yet).
do $$
begin
  if to_regclass('public.shared_playlists') is not null then
    execute 'drop policy if exists shared_playlists_insert on public.shared_playlists';
    execute 'create policy shared_playlists_insert on public.shared_playlists
      for insert with check (owner_id = auth.uid() and not public.is_banned())';
    execute 'drop policy if exists shared_playlists_update on public.shared_playlists';
    execute 'create policy shared_playlists_update on public.shared_playlists
      for update using (owner_id = auth.uid() and not public.is_banned())
      with check (owner_id = auth.uid() and not public.is_banned())';
    execute 'drop policy if exists shared_playlists_delete on public.shared_playlists';
    execute 'create policy shared_playlists_delete on public.shared_playlists
      for delete using (owner_id = auth.uid() and not public.is_banned())';
    execute 'drop policy if exists shared_members_insert_owner on public.shared_playlist_members';
    execute 'create policy shared_members_insert_owner on public.shared_playlist_members
      for insert with check (user_id = auth.uid() and role = ''owner''
        and public.is_shared_owner(playlist_id) and not public.is_banned())';
    execute 'drop policy if exists shared_members_delete on public.shared_playlist_members';
    execute 'create policy shared_members_delete on public.shared_playlist_members
      for delete using (not public.is_banned() and (
        (user_id = auth.uid() and role <> ''owner'')
        or (public.is_shared_owner(playlist_id) and role <> ''owner'')))';
    execute 'drop policy if exists shared_tracks_insert on public.shared_playlist_tracks';
    execute 'create policy shared_tracks_insert on public.shared_playlist_tracks
      for insert with check (public.is_shared_member(playlist_id)
        and added_by = auth.uid() and not public.is_banned())';
    execute 'drop policy if exists shared_tracks_delete on public.shared_playlist_tracks';
    execute 'create policy shared_tracks_delete on public.shared_playlist_tracks
      for delete using (not public.is_banned()
        and (public.is_shared_owner(playlist_id) or added_by = auth.uid()))';
    -- Shared-track covers: bounded http(s) URLs only, never base64.
    execute 'alter table public.shared_playlist_tracks
      drop constraint if exists shared_tracks_cover_url';
    execute 'alter table public.shared_playlist_tracks
      add constraint shared_tracks_cover_url
      check (cover = '''' or (cover ~ ''^https?://'' and char_length(cover) <= 2048))';
  end if;
  if to_regclass('public.user_devices') is not null then
    execute 'drop policy if exists user_devices_insert_own on public.user_devices';
    execute 'create policy user_devices_insert_own on public.user_devices
      for insert with check (auth.uid() = user_id and not public.is_banned())';
    execute 'drop policy if exists user_devices_update_own on public.user_devices';
    execute 'create policy user_devices_update_own on public.user_devices
      for update using (auth.uid() = user_id and not public.is_banned())
      with check (auth.uid() = user_id and not public.is_banned())';
  end if;
end $$;

-- Join-by-code RPC: banned users cannot join (security definer would
-- otherwise bypass the member-insert policy).
create or replace function public.join_shared_playlist(code text)
returns public.shared_playlists
language plpgsql security definer set search_path = public as $$
declare
  pl public.shared_playlists;
begin
  if auth.uid() is null then
    raise exception 'signed-out';
  end if;
  if public.is_banned() then
    raise exception 'banned';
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
