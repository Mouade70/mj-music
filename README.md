<div align="center">

<img src="public/icons/icon.svg" width="92" alt="MJ Music icon"/>

# MJ Music

**Full songs. Nothing cut short.**

An editorial, artwork-forward music PWA — full-length streams only,
never 30-second previews. Built by [Mouade](https://github.com/Mouade70).

[![License: GPL-3.0](https://img.shields.io/badge/license-GPL--3.0-e0521f)](LICENSE)
[![PWA](https://img.shields.io/badge/PWA-installable-e0521f)](#)
[![React](https://img.shields.io/badge/React-TypeScript-e0521f)](#tech)


</div>

## Why

Most free web players quietly fall back to 30-second previews. MJ Music
refuses to: if a full stream cannot be resolved, it says so honestly
instead of playing a clip and pretending.

## Features

- **Full-length playback** at 96 / 160 / 320 kbps, with a quality picker
- **Editorial home** — featured artwork, a numbered chart, artist and
  album shelves, mood shortcuts, recently played
- **Search** songs, albums and artists; artist pages with top songs,
  discography, singles and similar artists; full album pages
- **Now Playing** with blurred-artwork backdrop, synced lyrics (LRCLIB),
  queue view, shuffle, repeat (all/one), favorites, share
- **Radio** seeded from any song, topping itself up as it plays
- **Local-first library** — favorites, playlists and history in
  IndexedDB (Dexie); local by default; optional account sync below
- **Liquid Glass** floating mini player and tab bar, light and dark
  themes, English and Arabic (full RTL)
- **Media Session** integration (lock-screen / headset controls) and an
  installable, offline-shell PWA

## How playback works

```text
Search / home ──► JioSaavn API instances (failover, 3 public mirrors)
                     │  full stream URLs arrive inline with results
                     ▼
                  <audio> ──► aac.saavncdn.com (range-seekable, CORS-open)
                     │
   no confident match ▼
                  Audius (independent catalogue, non-gated tracks only)
                     │
                     ▼
                  honest error — never a preview clip
```

The engine hunt behind this design — what was tested live, what was
bot-blocked, and why — is documented in
[docs/ENGINE_HUNT_REA.md](docs/ENGINE_HUNT_REA.md).

Catalogue honesty: English and Hindi/Bollywood coverage is strong;
Arabic/Algerian coverage is weak (originals are often missing), which is
a limitation of the upstream catalogue, not something the UI hides.

## Tech

React + TypeScript + Vite, Zustand for player state, Dexie for the local
library, vite-plugin-pwa for the service worker. Music APIs are contacted directly. Optional Supabase accounts sync only profile, library metadata, taste signals, shared playlists and device type for Admin; local files/downloads stay on device. Banned accounts are blocked by RLS. See in-app Privacy.

## Run it

```bash
npm install
npm run dev     # local development
npm run build   # typecheck + production build into dist/
```

## Credits & inspiration

- [Metrolist](https://github.com/MetrolistGroup/Metrolist) and the
  InnerTune/OuterTune family — inspiration for the full-song,
  lyrics-first, local-library product shape (no code copied; their
  YouTube engine cannot run from a browser, see the engine hunt doc).
- [sumitkolhe/jiosaavn-api](https://github.com/sumitkolhe/jiosaavn-api)
  and the public instances of it that serve the catalogue.
- [Audius](https://audius.co) for the fallback catalogue,
  [LRCLIB](https://lrclib.net) for synced lyrics.

MJ Music is an unofficial client. It is not affiliated with JioSaavn,
Audius or any label, and it does not host or license any music.

## License

[GPL-3.0](LICENSE) © Mouade

Third-party icons, spinners and animations are credited in [docs/CREDITS.md](docs/CREDITS.md). Terms & Privacy live in the app (Settings).
