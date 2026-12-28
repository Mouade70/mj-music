# MJ Music — Supabase account, sync & admin

Optional and local-first: without Supabase configured, MJ Music works exactly
as before on-device. With it, only **account profile + taste + library**
(playlists/favorites/history) sync. Downloads/audio never leave the device.

## Setup (Mouade, ~10 minutes, free tier)
1. Create a project at https://supabase.com (free plan is enough).
2. Dashboard → **SQL Editor** → paste all of `supabase/schema.sql` → Run.
   This creates `profiles`, `libraries`, `app_config`, the `avatars` bucket,
   RLS policies on everything, and the signup trigger.
3. Dashboard → **Authentication → URL Configuration**:
   - Site URL: `https://mj-music-zeta.vercel.app`
   - Redirect URLs: add `https://mj-music-zeta.vercel.app/` (and your dev URL if needed).
4. Google sign-in (optional): Google Cloud Console → OAuth client (Web) with
   authorised redirect URI `https://YOUR-PROJECT.supabase.co/auth/v1/callback`,
   then Supabase → Authentication → Providers → Google → paste Client ID/Secret.
   Email/password works without this step.
5. In MJ Music → Settings → Account & Sync: paste **Project URL** and the
   **anon (public) key** (Dashboard → Project Settings → API Keys).
   ⚠️ Never paste the `service_role` / secret key anywhere in the app or repo —
   it bypasses all RLS. The anon key is public by design; RLS protects data.
   For a permanent build, set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY`
   in Vercel env instead.
6. Sign up in the app, then make yourself admin in SQL Editor:
   ```sql
   update public.profiles set role = 'admin' where email = 'YOUR-EMAIL@example.com';
   ```
   Reopen Settings: the Admin section lists users/profiles/library stats,
   lets you change roles and publish an announcement shown to everyone.

## Security model
- Client holds only the anon key + the user's own JWT.
- RLS: users touch only their own `profiles`/`libraries` rows and their own
  `avatars/<uid>/` folder; role cannot be self-promoted (update policy pins it).
- Admins read all profiles/libraries and write `app_config`; admins cannot
  write other users' libraries.
- `app_config` is world-readable (announcement) and admin-writable only.

## Recommendations note
Taste shelves use a hybrid engine: taste vector (tags/language/artist/energy)
+ MMR diversity + session context, candidate graphs from Deezer related
artists (keyless) and Last.fm similar artists/tracks when a free Last.fm API
key is pasted in Settings (stored locally only, never synced).
