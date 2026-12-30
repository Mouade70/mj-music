# MJ Music 4.1.0 — Native parity pass

True native Android app: Kotlin + Jetpack Compose + Media3 (ExoPlayer).
No WebView, not a wrapped website. This release brings the native app to
the same design, engine and feature set as the web app.

## Download
- `mj-music-4.1.0.apk` (14 MB) — Android 8.0+ (API 26+), versionCode 410
- SHA-256: `c341df5edc38b336492b1f40f4a62e1d1b6e6afe17a5afd79a0d7a0de43fba85`
- Signed with the same MJ Music release key as 3.2.0/3.3.0/4.0.0 —
  installs over them, keeps your library

## Design
- iOS 26 Liquid Glass: floating tab pill + separate search circle, glass
  mini player with progress edge, large titles, 20px margins, 56px rows
  with 44px artwork, shelves, Top Picks large cards
- Dark (true black) / light / system, accent #FA2D48, no purple
- Now Playing over blurred artwork, labeled glass toolbar, lyrics
  hierarchy (current 28 bold, past/upcoming dimmed)
- Settings as grouped iOS lists on separate screens

## Accounts & languages
- Auth gate first screen: sign in / create account tabs, email code only
  after signup, forgot password, guest mode
- Onboarding: name, country, language
- 9 languages: English, العربية (RTL), Français, Deutsch, Русский,
  Українська, Español, 中文, 日本語
- Ban screen (banned for suspicious activity, contact support), admin
  badge + admin panel (users, ban/unban, announcement)
- Same Supabase database as web: library sync both ways

## Music
- Home: greeting, Top Picks, global trending (iTunes RSS + Deezer chart
  resolved to full songs), Arabic & Maghrebi, Daily Mix and
  "because you listened" from your taste, new releases, notifications
- New and Radio tabs: new-release albums, stations, genre tiles
- Search: instant suggestions, All/Songs/Artists/Albums/Playlists,
  Arabic transliteration, originals filter (AI/cover/karaoke/nightcore/
  sped-up/YouTube-like dropped), blue verified badge, official artwork
  (iTunes → Deezer → Saavn, never YouTube artwork), dedupe, famous first
- Artist pages: portrait, followers, latest release, top songs, albums,
  singles, similar artists; album pages with full tracklists
- Player: queue (jump/remove), shuffle/repeat, radio, word-by-word synced
  lyrics with tap-to-seek, share, favorite/playlist/download
- Library: pin card, playlists with collage covers, favorites, history
  with Replay stats and top artists, offline downloads (bulk), local
  files incl. FLAC, playlist-link import (Spotify/Apple/YouTube/Deezer/
  TuneMyMusic), file import (CSV/JSON/M3U), TuneMyMusic share export,
  collaborative playlists with invite codes
- Settings: profile photo/country, appearance/language, quality
  96/160/320 kbps, 5-band equalizer, lyrics size/sync, storage, library
  backup export/import, notifications, terms/privacy

## Engine & native
- JioSaavn (3 instances with fallback + cache), Audius fallback,
  iTunes/Deezer charts and artwork, ListenBrainz similar artists, LRCLIB
- Media3 background/lock-screen/notification playback, gapless queue,
  512 MB stream cache, audio focus, haptics, back navigation, animations
- Full songs only. No previews, no sleep timer, no karaoke.

Web/PWA version: https://mj-music-zeta.vercel.app
