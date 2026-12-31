<p align="center">
  <img src="docs/banner.svg" alt="MJ Music" width="100%">
</p>

<p align="center">
  <strong>A premium music app for full songs — never 30-second previews.</strong>
</p>

<p align="center">
  <a href="https://mj-music-download.vercel.app"><img alt="Download page" src="https://img.shields.io/badge/Download-mj--music--download.vercel.app-fa2d48"></a>
  <a href="https://mj-music-zeta.vercel.app"><img alt="Live app" src="https://img.shields.io/badge/Live-mj--music--zeta.vercel.app-fa2d48"></a>
  <a href="https://github.com/Mouade70/mj-music/releases/latest"><img alt="Android APK" src="https://img.shields.io/badge/Android-APK%20download-fa2d48"></a>
  <a href="LICENSE"><img alt="License GPL-3.0" src="https://img.shields.io/badge/license-GPL--3.0-fa2d48"></a>
  <img alt="PWA" src="https://img.shields.io/badge/PWA-installable-111111">
  <img alt="Languages" src="https://img.shields.io/badge/languages-9-111111">
</p>

---

**MJ Music** is an independent, artwork-forward music app built by
[Mouade](https://github.com/Mouade70). It plays **full-length songs only**:
if a full stream cannot be resolved, it says so honestly instead of
playing a preview clip and pretending. It runs as an installable PWA on
any device and as a native Android APK, with the same library, accounts
and design on both.

## Download

**[Download page](https://mj-music-download.vercel.app)** — Android APK, web app and step-by-step install guides for every platform, in 9 languages.

| Platform | Get it |
| --- | --- |
| Android (APK) | [Latest release](https://github.com/Mouade70/mj-music/releases/latest) — download `mj-music-4.5.0.apk`, allow installs from your browser, open it |
| Web / PWA | [mj-music-zeta.vercel.app](https://mj-music-zeta.vercel.app) — install from the browser menu for an app icon and offline shell |
| iPhone / iPad | Open the web app in Safari, then Share → Add to Home Screen |

Android 8.0 (API 26) or newer is required for the APK. The APK is signed
with the project's release key; updates install over previous versions.

## Why MJ Music?

| Problem | How others solve it | How MJ Music solves it |
| --- | --- | --- |
| Free players quietly fall back to 30-second previews | Preview clips labelled as playback | Full streams only, or an honest error |
| Search floods with AI covers and re-uploads | Raw catalogue order | Official-artist registry + discography check; originals first, verified badge |
| Wrong or YouTube-sourced artwork | Whatever thumbnail exists | Official Apple/Deezer artwork first; YouTube images are banned outright |
| Lyrics drift behind the audio | Static timestamps | On-device alignment engine that measures the real stream |
| Library locked inside one service | Manual rebuilding | Import from Spotify, Apple Music, YouTube Music, Deezer, TuneMyMusic and files |

## Features

- **Full-length playback** at 96 / 160 / 320 kbps with a quality picker,
  gapless next-track preload, Media Session lock-screen controls and
  background playback
- **Smart search** — intent-aware (artist + song in any order), Arabic
  phonetic and transliteration matching, typo correction, famous-first
  ranking, instant suggestions
- **Originals only** — an artist registry cross-checks iTunes and Deezer
  catalogues and discographies, so AI covers, tributes and re-uploads
  are filtered out and real artists carry a verified badge
- **Synced lyrics, word by word** — LRCLIB lines plus an on-device
  alignment engine (FFT onsets + DTW) that corrects timing against the
  actual audio stream
- **Recommendations** — on-device taste vector, item-item collaborative
  filtering and matrix factorization, blended with ListenBrainz
  similar-artist/song data from real listeners
- **Library that travels** — playlists, favourites, history, downloads
  and local files; import public playlist links or export files
  (CSV/JSON/M3U8/XML), send playlists to TuneMyMusic, automatic collage
  or custom playlist covers
- **Offline** — in-app downloads, bulk library download, local audio
  import (MP3/M4A/WAV/OGG/Opus/WebM and FLAC decoded on-device),
  offline PWA shell
- **Accounts** — email + verification code, Google sign-in, profile
  photo, auto-detected country with flag, collaborative playlists,
  notifications, Admin panel with user management and banning enforced
  by database row-level security
- **Design** — Apple Music-inspired iOS 26 Liquid Glass interface,
  light and dark themes audited for contrast, phone/tablet/laptop
  layouts, 9 languages with full Arabic RTL, accessible dialogs and
  44px touch targets

## How it works

```mermaid
flowchart LR
    UI[Home / Search / Radio] --> RANK[Ranking + originals filter]
    RANK --> SAAVN[JioSaavn instances<br/>full streams to 320 kbps]
    RANK --> AUDIUS[Audius fallback]
    RANK --> VERIFY[iTunes + Deezer<br/>artist registry + artwork]
    UI --> LYRICS[LRCLIB + on-device<br/>alignment engine]
    UI --> LIB[(IndexedDB library<br/>downloads + local files)]
    LIB -. optional sync .-> SUPA[Supabase accounts<br/>profile + library metadata]
```

Playback resolves through public
[jiosaavn-api](https://github.com/sumitkolhe/jiosaavn-api) instances
with automatic failover; stream URLs arrive inline with search results
and are range-seekable. Audius is the honest fallback for independent
catalogue. The full engine hunt — what was tested live, what was
bot-blocked, and why — is in
[docs/ENGINE_HUNT_REA.md](docs/ENGINE_HUNT_REA.md), and provider
health/self-hosting notes are in
[docs/ENGINE_PROVIDERS.md](docs/ENGINE_PROVIDERS.md).

Catalogue honesty: English and Bollywood coverage is strong; Arabic and
Maghrebi originals are often missing upstream. MJ Music ranks and
matches Arabic names as well as the catalogue allows, and never hides
that limit behind covers presented as originals.

## Privacy and sync

- Local-first: library, downloads, local files and listening history
  live on your device by default.
- With an account, only your profile, library **metadata** (names and
  track references, never audio), taste signals, shared playlists and
  device type (visible to Admin) sync through Supabase. Local files and
  downloads never leave the device.
- Banned accounts are blocked at the database layer (RLS), not just in
  the UI. Account deletion is self-service via a one-time email link.
- No ads, no analytics, no tracking. Full Terms & Privacy are in the
  app under Settings → About, in all 9 languages.

## Quick start (from source)

```bash
npm install
npm run dev      # local development
npm test         # engine test suite
npm run build    # typecheck + production build into dist/
```

## Build the Android APK

The Android app is a [Capacitor](https://capacitorjs.com) shell with a
native playback engine: ExoPlayer (Media3) runs in a foreground
MediaSession service, so music keeps playing with the screen off or the
app swiped away, with lock-screen and notification controls, audio-focus
handling, a 512 MB stream cache for offline replay, and hardware EQ.
Local files and in-app downloads play through the same interface.
the same web build — bundled locally, so the interface works offline
and only music/API traffic needs the network.

```bash
npm run android:sync   # web build + sync into android/
npm run android:apk    # + Gradle assembleRelease
```

Requirements: JDK 21 and the Android SDK (platform 35, build-tools
35). Release signing reads `MJ_KEYSTORE` and `MJ_KEYSTORE_PASSWORD`
from the environment; without them the release APK is unsigned. The
keystore itself is never committed.

## Project layout

```text
src/engine/    playback, search, ranking, registry, lyrics alignment,
               recommendations, import, downloads, sync
src/components/  auth, account, shared playlists, legal, dialogs
android/       Capacitor Android project (app.mjmusic.android)
api/           serverless playlist-link import endpoint
supabase/      schema, RLS policies, ban/device/deletion SQL
docs/          engine research, design measurements, credits
tests/         node test suite for the engine
```

## Credits

- [Metrolist](https://github.com/MetrolistGroup/Metrolist) — product-shape
  inspiration (no code copied; its engine cannot run in a browser)
- [sumitkolhe/jiosaavn-api](https://github.com/sumitkolhe/jiosaavn-api)
  and its public instances — catalogue and streams
- [Audius](https://audius.co), [LRCLIB](https://lrclib.net),
  [ListenBrainz](https://listenbrainz.org), iTunes and Deezer public
  catalogues — fallback, lyrics, recommendations, verification
- Icons, spinners and animations are credited in
  [docs/CREDITS.md](docs/CREDITS.md)

MJ Music is an unofficial client. It is not affiliated with JioSaavn,
Audius, Apple, Deezer or any label, and it does not host or license any
music.

## License

[GPL-3.0](LICENSE) © [Mouade](https://github.com/Mouade70)
