-- MJ Music — admin ban/unban. Run once in Supabase SQL Editor (existing projects).
alter table public.profiles add column if not exists banned boolean not null default false;
alter table public.profiles add column if not exists ban_reason text not null default '';
alter table public.profiles add column if not exists banned_at timestamptz;
create or replace function public.is_banned() returns boolean language sql stable security definer set search_path=public as $$ select exists(select 1 from public.profiles where id=auth.uid() and banned); $$;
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
drop policy if exists libraries_write_own on public.libraries;
create policy libraries_write_own on public.libraries for insert with check (auth.uid()=user_id and not public.is_banned());
drop policy if exists libraries_update_own on public.libraries;
create policy libraries_update_own on public.libraries for update using (auth.uid()=user_id and not public.is_banned()) with check (auth.uid()=user_id and not public.is_banned());
-- Admin bans/unbans from the app (profiles_update_own admin branch). Banned
-- users can still read their profile (to see the ban screen) but cannot
-- write profile/library; the app blocks all use while banned.

-- Full banned-write closure (shared playlists, devices, avatars,
-- library delete, banned-admin) lives in banned-permissions.sql —
-- run that file too; this file alone does not close those paths.
