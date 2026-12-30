-- MJ Music — Admin user info: full name, chosen country + IP country,
-- device, last platform use. Run once in Supabase SQL Editor.
-- Idempotent: safe to re-run. Only the IP *country code* is stored,
-- never the IP address itself.
alter table public.profiles add column if not exists ip_country text not null default '';
alter table public.profiles add column if not exists last_seen_at timestamptz;
alter table public.profiles add column if not exists last_platform text not null default ''
  check (char_length(last_platform) <= 40);
alter table public.user_devices add column if not exists ip_country text not null default '';
alter table public.user_devices add column if not exists platform text not null default ''
  check (char_length(platform) <= 40);
-- Chosen country is mandatory for new profiles: keep a real code,
-- 'global' only when the user explicitly picks it in the app.
alter table public.profiles alter column country set default 'global';
