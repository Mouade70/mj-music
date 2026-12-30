# MJ Music Native — Kotlin Android

True native Android app: **Kotlin + Jetpack Compose + Media3 (ExoPlayer)**.
No WebView, no wrapped website. Same design (`../DESIGN.md`), same engine
and same Supabase database as the web app — see `../docs/NATIVE_DATABASE.md`
for database guidance.

## Features (4.1.0 parity pass)

- Design: iOS 26 Liquid Glass floating dock + search circle, glass mini
  player, large titles, dark (true black) / light, accent `#FA2D48`,
  Top Picks large cards, shelves, grouped iOS settings on separate screens
- Auth gate first: sign in / create account, email code only after signup,
  forgot password, guest mode, ban screen, onboarding (name/country/language)
- 9 languages (EN/AR/FR/DE/RU/UK/ES/ZH/JA), Arabic RTL
- Home: greeting, Top Picks, global trending (iTunes RSS + Deezer chart
  resolved to full songs), Arabic & Maghrebi, Daily Mix and
  "because you listened" from taste, new releases, notifications
- Search: instant suggestions, All/Songs/Artists/Albums/Playlists filters,
  Arabic transliteration, originals filter (AI/cover/karaoke/nightcore/
  sped-up/YouTube-like dropped), verified blue badge + official artwork
  (iTunes, then Deezer, then Saavn — never YouTube artwork)
- Artist pages (portrait, followers, latest release, top songs, albums,
  singles, similar) and album pages with full tracklists
- Player: queue, shuffle/repeat, radio, word-by-word synced lyrics with
  tap-to-seek, share, favorite/playlist/download, swipe artwork/mini
- Library: pin card, playlists with collage covers (create/rename/delete),
  favorites, history + Replay stats, offline downloads (bulk), local files
  via SAF (incl. FLAC), playlist-link import (Spotify/Apple/YouTube/
  Deezer/TuneMyMusic via the production `/api/import`), file import
  (CSV/JSON/M3U), TuneMyMusic share-link export, collaborative playlists
  (create/join by invite code) on the shared Supabase tables
- Settings: account/profile photo/country, appearance, language, playback
  quality 96/160/320, 5-band equalizer, lyrics size/sync offset, storage,
  library backup export/import, notifications, terms/privacy, admin panel
  (users, ban/unban, announcement) for admins
- Engine: JioSaavn (3 instances, timeouts, cache), Audius fallback,
  iTunes/Deezer charts + artwork, ListenBrainz similar artists, LRCLIB
- Native: Media3 background/lock-screen/notification playback, gapless,
  512 MB stream cache, audio focus, haptics, back navigation, animations

Full songs only — no previews. No sleep timer, no karaoke.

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
