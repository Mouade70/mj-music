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

## Devices + account deletion (2026-12-29)
Run `supabase/devices-account-deletion.sql` once in the SQL Editor
(it is also appended to `schema.sql` for fresh installs). It adds:
- `user_devices` — signed-in device type/model/OS/browser/last-seen.
  Users insert/update only their own rows; **only Admin can read**
  (RLS). Shown per user in Settings → Account → Admin.
- Secure account deletion — Settings → Account → Delete Account
  creates a 30-minute request (`request_account_deletion` RPC) and
  Supabase emails a single-use confirmation (magic) link to the
  account address (Google accounts included). Clicking it creates a
  fresh session; `delete_my_account` (security definer) verifies the
  session was issued after the request, then deletes avatar files,
  tracks added to shared playlists, and the auth user — cascading
  profile, library, devices, owned shared playlists and memberships.
  No `service_role` key exists in the client or repo.

### Deletion email must be a LINK, not a code (2026-12-29)
`POST /auth/v1/otp` (deletion confirmation) uses the **Magic Link**
template, which previously displayed `{{ .Token }}` — so deletion
emails arrived as codes. Fix in the Dashboard (browser step):
Authentication → Email Templates → **Magic Link**: subject
`Confirm deleting your MJ Music account`, body =
`docs/supabase-magic-link-deletion-template.html` (contains
`{{ .ConfirmationURL }}`, no `{{ .Token }}`). Also add redirect URL
`https://mj-music-zeta.vercel.app/?delete-account=1` under
Authentication → URL Configuration. Leave Confirm-signup and
Reset-password templates code-based. The app sends no PKCE verifier
for deletion (link must work on any device) and rebuilds the local
delete intent from the fresh session when the link is opened
elsewhere; the RPC fresh-session proof remains the guard.
