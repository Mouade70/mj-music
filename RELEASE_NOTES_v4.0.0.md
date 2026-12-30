# MJ Music 4.0.0 — Native Kotlin Android

True native Android app: Kotlin + Jetpack Compose + Media3 (ExoPlayer).
No WebView, not a wrapped website.

## Download
- `mj-music-4.0.0.apk` (14 MB) — Android 8.0+ (API 26+)
- SHA-256: `291e3d61e37559414ef4c133832daaa8ea1b9a96ad5705f3955a6b30b000453e`
- Signed with the same MJ Music release key as 3.2.0/3.3.0 — installs over them

## What's inside
- Home, search (full songs only), synced lyrics, library, playlists,
  downloads, local files, history
- Native playback service: background, lock screen, notification controls,
  stream cache, gapless queue, shuffle/repeat
- Accounts on the same Supabase database as the web app: email + code,
  profile, admin badge, ban state, library sync
- Database guidance: `docs/NATIVE_DATABASE.md`

Web/PWA version: https://mj-music-zeta.vercel.app
