# MJ Music Native — Kotlin Android

True native Android app: **Kotlin + Jetpack Compose + Media3 (ExoPlayer)**.
No WebView, no wrapped website. Same Supabase database and music engine as
the web app — see `../docs/NATIVE_DATABASE.md` for database guidance.

## Features

- Home (trending, Arabic picks, recently played, admin announcement)
- Search (full songs only, JioSaavn engine with instance fallback)
- Native playback service: background, lock screen, notification controls,
  512 MB stream cache, gapless queue, shuffle/repeat, radio suggestions
- Synced lyrics (LRCLIB), tap a line to seek
- Library: favorites, playlists, downloads (offline), local audio files,
  history — local-first, works signed-out
- Accounts: Supabase email/password + email-code confirmation, profile,
  admin badge, ban state, library sync (shared with the web app)

## Build

Requires JDK 17+ and Android SDK 36.

```bash
cd android-native
gradle :app:assembleRelease
# signed release (same key as previous APKs, installs over them):
MJ_KEYSTORE=/path/to/mj-music-release.keystore \
MJ_KEYSTORE_PASSWORD=... \
gradle :app:assembleRelease
```

Application id `app.mjmusic.android`, minSdk 26 (Android 8+), targetSdk 36.
