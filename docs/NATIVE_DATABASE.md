# MJ Music Native (Kotlin) — Database Guidance

The native Android app (`android-native/`, Kotlin + Jetpack Compose + Media3,
**no WebView**) uses the **same Supabase project and database** as the web/PWA
app, so accounts and libraries are shared between web and native.

- Project: `mj-music` — `https://eahgoyorawuynpzlblhu.supabase.co` (eu-west-3)
- Client key: only the **public publishable key** ships in the app.
  The `service_role` key must never be in any client.

## Tables the native app uses

| Table | Columns used | Native usage |
|---|---|---|
| `public.profiles` | `id, email, name, country, avatar_url, role, banned, ban_reason` | Read own profile after sign-in (name, admin badge, ban screen state). Row auto-created by the `handle_new_user` trigger on signup. |
| `public.libraries` | `user_id, playlists, favorites, history, taste, updated_at` | Pull on sign-in, merge (union by track id / playlist name), push back (upsert on `user_id`). |
| `public.app_config` | `id=1, announcement, flags` | Read announcement shown on Home. Admin-only writes. |

Shared/collaborative playlists (`shared_playlists`, `shared_playlist_members`,
`shared_playlist_tracks`) and `user_devices` exist in the same database
(`supabase/collab.sql`, `supabase/devices-account-deletion.sql`) and are the
next native integration step; the schema already supports them.

## Auth flow (native)

1. Email + password → `POST /auth/v1/token?grant_type=password`
2. Sign up → `POST /auth/v1/signup`; if email confirmation is required the app
   asks for the **code** (not a link) → `POST /auth/v1/verify` (`type=signup`)
3. Session (access + refresh token) stored in app-private SharedPreferences;
   refresh via `grant_type=refresh_token`.
4. Every REST call sends `apikey: <publishable>` and
   `Authorization: Bearer <access_token>`.

Google sign-in is not wired in native v4.0.0 yet (needs Custom Tabs + deep
link `app.mjmusic.android://auth` added to Supabase redirect URLs). Email +
code works fully and reaches the same account as the web app.

## Security rules already enforced by the database

- RLS on every table; a user can only read/write **their own** library.
- Banned users cannot write profile/library/shared playlists/devices/avatars
  (`supabase/banned-permissions.sql`); a banned admin loses admin rights.
- `role` / `banned` fields are protected by the `protect_profile_fields`
  trigger — clients cannot promote or unban themselves.
- No audio is stored in the database: only account, taste and library
  metadata. Downloads and local files stay on the device.

## Sync semantics (native)

- Local-first: favorites/playlists/history/downloads/local files live in
  app-private JSON storage and work fully offline / signed-out.
- On sign-in: pull cloud library → merge union (nothing is deleted) → push.
- "Sync library now" in Account repeats pull-merge-push on demand.
- Track identity is the source id (`saavn:<id>`), identical to the web app,
  so the same song deduplicates across web and native.

## If you extend the database

1. Add the SQL file under `supabase/` (idempotent, `if not exists`).
2. Enable RLS and write policies before any client reads the table.
3. Run it once in Supabase Dashboard → SQL Editor.
4. Document the table here and in `docs/SUPABASE.md`.
