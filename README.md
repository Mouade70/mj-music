# MJ Music

Full songs only. A Metrolist-style music PWA by Mouade — YouTube Music
catalog, an Innertube playback engine, synced lyrics, radio, and a
local-first library. No 30-second previews, ever.

![MJ Music on mobile](docs/screenshots/mobile-home.png)
![MJ Music on desktop](docs/screenshots/desktop-home.png)

Live: https://mj-music-zeta.vercel.app

## Why MJ Music

| Problem | How others solve it | How MJ Music solves it |
|---|---|---|
| Web players only get 30s previews | Label previews and hope | Real full-song streams via Innertube playback clients (the Metrolist approach), with Piped and Audius fallbacks |
| Catalog search is shallow | Scrape generic video search | YouTube Music catalog search + suggestions, like Metrolist |
| Library locked to an account | Cloud-first | Local-first IndexedDB: liked, playlists, recent — no account |

## Features

- Home: trending hero, quick picks, trending / new & hot / independent shelves, continue listening
- Instant search over the full YouTube Music catalog, with suggestions and recent searches
- Player: queue, shuffle, repeat, radio (related songs), Media Session, synced LRCLIB lyrics with tap-to-seek
- Library: liked songs, playlists, recently played — stored on-device
- Dark (default) and light themes, teal/orange accent, English + Arabic RTL
- Installable PWA with offline shell and artwork caching

## How it works

```mermaid
flowchart LR
  UI[React UI] --> Store[Player store + queue/radio]
  UI --> Catalog[Catalog client]
  Catalog --> ApiSearch["/api/search · /api/trending"]
  ApiSearch --> YTM[Innertube WEB_REMIX<br/>YouTube Music catalog]
  ApiSearch --> Piped[Piped music_songs]
  Store --> Resolver[Stream resolver]
  Resolver --> ApiPlayer["/api/player"]
  ApiPlayer --> Clients[VISIONOS → ANDROID_VR → IOS<br/>→ WEB_REMIX → ANDROID_MUSIC]
  Resolver --> PipedStreams[Piped /streams]
  Resolver --> Audius[Audius full-track match]
  Store --> Proxy["/api/proxy range fallback"]
  UI --> DB[(Dexie / IndexedDB)]
```

Stream resolution is a chain, and every step returns a **complete song**:
own Innertube player endpoint first, then Piped extraction instances, then a
confident Audius full-track match. If everything refuses, the app says so —
it never substitutes a preview.

The engine is a clean-room web port of the architecture documented by
Metrolist (GPL-3.0); see
[docs/REA_ENGINE_PORT.md](docs/REA_ENGINE_PORT.md) for the evidence and the
module-by-module mapping. No Metrolist code was copied.

## Quick start

```bash
npm install
npm run dev     # UI only; /api functions need `vercel dev` or a deployment
npm run build
```

Deploying to Vercel gives you the serverless functions in `api/`
(`player`, `search`, `trending`, `proxy`) automatically.

## Sources & honesty

Catalog metadata comes from the YouTube Music catalog via Innertube; streams
come from Innertube playback clients, Piped instances, or Audius (full tracks
shared by artists). Availability depends on the resolving server's IP —
some clients get bot-flagged, which is why the fallback chain exists.
MJ Music does not circumvent DRM and does not claim a licensed catalog.

## License

GPL-3.0, like Metrolist. See [LICENSE](LICENSE).
