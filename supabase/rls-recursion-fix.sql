-- MJ Music — RLS recursion fix. Run once in Supabase SQL Editor
-- (project mj-music). Idempotent: safe to re-run.
--
-- Problem: profiles_update_own compared role/banned/ban_reason
-- against `(select ... from public.profiles where id = auth.uid())`
-- inside its own WITH CHECK. That self-reference re-enters RLS on
-- profiles and can raise "infinite recursion detected in policy"
-- for ordinary profile updates.
--
-- Fix: the policy only checks ownership/ban state via the
-- SECURITY DEFINER helpers; protected fields are pinned to OLD by
-- a BEFORE UPDATE trigger (admins and dashboard/service contexts
-- bypass). No policy on profiles references profiles any more.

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

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own on public.profiles
  for update using (auth.uid() = id or public.is_admin())
  with check (public.is_admin() or (auth.uid() = id and not public.is_banned()));

-- Verify (expect: policy with no self-reference, trigger present):
-- select policyname, qual, with_check from pg_policies
--  where schemaname='public' and tablename='profiles';
-- select tgname from pg_trigger
--  where tgrelid='public.profiles'::regclass and not tgisinternal;
