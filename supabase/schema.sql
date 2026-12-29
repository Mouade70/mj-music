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
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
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
  with check (
    public.is_admin()
    or (auth.uid() = id and not public.is_banned() and role = (select role from public.profiles where id = auth.uid()) and banned = (select banned from public.profiles where id = auth.uid()) and ban_reason = (select ban_reason from public.profiles where id = auth.uid()))
  );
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
  for delete using (auth.uid() = user_id);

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
  );
drop policy if exists avatars_update_own on storage.objects;
create policy avatars_update_own on storage.objects
  for update using (
    bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text
  );

-- ============================================================
-- MAKE YOURSELF ADMIN (after you sign up once in the app):
--   update public.profiles set role = 'admin'
--   where email = 'YOUR-EMAIL@example.com';
-- ============================================================
