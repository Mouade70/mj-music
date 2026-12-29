-- MJ Music — admin ban/unban. Run once in Supabase SQL Editor (existing projects).
alter table public.profiles add column if not exists banned boolean not null default false;
alter table public.profiles add column if not exists ban_reason text not null default '';
alter table public.profiles add column if not exists banned_at timestamptz;
create or replace function public.is_banned() returns boolean language sql stable security definer set search_path=public as $$ select exists(select 1 from public.profiles where id=auth.uid() and banned); $$;
drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles for update using (auth.uid()=id or public.is_admin())
 with check (public.is_admin() or (auth.uid()=id and not public.is_banned() and role=(select role from public.profiles where id=auth.uid()) and banned=(select banned from public.profiles where id=auth.uid()) and ban_reason=(select ban_reason from public.profiles where id=auth.uid())));
drop policy if exists libraries_write_own on public.libraries;
create policy libraries_write_own on public.libraries for insert with check (auth.uid()=user_id and not public.is_banned());
drop policy if exists libraries_update_own on public.libraries;
create policy libraries_update_own on public.libraries for update using (auth.uid()=user_id and not public.is_banned()) with check (auth.uid()=user_id and not public.is_banned());
-- Admin bans/unbans from the app (profiles_update_own admin branch). Banned
-- users can still read their profile (to see the ban screen) but cannot
-- write profile/library; the app blocks all use while banned.
