# MJ Music

Premium music streaming PWA — Apple Music meets modern iOS design, with its own MJ identity.

![MJ Music mobile](docs/screenshots/mobile-home.svg)

## Why MJ Music

| Problem | How others solve it | How MJ Music solves it |
|---|---|---|
| Full catalogs need licensed deals | Claim or scrape catalogs | Honest sources: Audius full tracks, iTunes previews labelled as previews |
| Players feel like dashboards | Generic card grids | Editorial, artwork-forward, warm-white design |
| Library locked to accounts | Cloud-first | Local-first IndexedDB library, no account needed |

## Features

- Home with greeting, trending hero, popular artists, new releases, continue listening
- Instant search across songs, artists and albums, with search history
- Explore by genre, artist and album pages, playlists with reorder/shuffle
- Persistent player: queue, shuffle, repeat, Media Session, synced lyrics (LRCLIB)
- Library in IndexedDB: liked songs, saved albums/artists, playlists, recently played
- English + Arabic RTL, light (default) and dark themes
- Installable PWA with offline shell

## Quick start

```bash
npm install
npm run dev
npm run build
```

## How it works

```mermaid
flowchart LR
  UI[React UI] --> Player[PlaybackController + QueueManager]
  UI --> Providers[MusicProvider interface]
  Providers --> Audius[Audius full tracks]
  Providers --> iTunes[iTunes previews + metadata]
  Player --> Audio[HTMLAudio + Media Session]
  UI --> DB[(Dexie / IndexedDB)]
```

## Sources & honesty

Audius provides full streams shared by artists. iTunes provides metadata, artwork and
30-second previews — labelled "Preview" everywhere. MJ Music does not claim access to
any licensed catalog and does not circumvent DRM.

## Credits & license

Architecture inspired by [Metrolist](https://github.com/mostafaalagamy/Metrolist)
(clean-room reimplementation, no code copied). GPL-3.0 — see [LICENSE](LICENSE).
