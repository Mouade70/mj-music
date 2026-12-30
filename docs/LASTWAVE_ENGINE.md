# LastWave-inspired YouTube Music engine (web)

MJ Music's web app gained a YouTube Music (InnerTube) engine inspired
by [LastWave](https://github.com/Clash-Projects/LastWave-Native)
(GPL-3.0, same licence family as MJ Music). It is a clean-room
reimplementation: LastWave was read as reference for *which* clients
and endpoints to use and in *what order*; no LastWave code, assets, or
text were copied. Credit also lives in `docs/CREDITS.md`.

Scope: **web only**. `android/` and `android-native/` are untouched.
The UI, Supabase accounts, libraries, downloads and local files are
unchanged; no schema or user-data changes.

## The honest limit: datacenter bot-blocking

Measured before and during this work (2026-12-30):

- From a **datacenter IP**, InnerTube player requests for every
  client in the ladder return `LOGIN_REQUIRED` / `UNPLAYABLE` —
  "Sign in to confirm you're not a bot". Verified live on Vercel
  production (2026-12-30): `player` is bot-blocked for all five
  clients, while `search`, `next` and `browse` **do answer** with
  real catalogue data. Health/cooldown is therefore tracked per
  capability (catalogue vs player) so the player block never
  disables search/radio. InnerTube sends no CORS headers, so
  browser-direct calls are not an option either.
- From a **residential IP**, the same code works: search returns the
  official catalogue (e.g. "Adele Hello" → Hello — Adele, album *25*),
  `next` returns a real radio queue, artist/album browse returns real
  discographies (Jul, Adele *25*), and the VISIONOS client returns a
  direct audio stream URL.

So on Vercel production today: YTM **search, radio and artist/album
browse work live** and enrich the catalogue, while YTM **playback is
bot-blocked** and full songs keep coming from JioSaavn with Audius
fallback, exactly as before. If the player check ever relaxes for
the egress IP, YTM playback lights up with no further code change.
Nothing in the UI claims YouTube playback works from Vercel.

## Architecture

```
browser ──GET /api/ytmusic?action=…──▶ Vercel route (api/ytmusic.js)
                                          │  validated ids only,
                                          │  fixed upstream hosts,
                                          │  rate-limited per IP
                                          ▼
                              InnerTube (music.youtube.com)
```

### `api/ytmusic.js` (server route)

- Actions: `search` (WEB_REMIX; `filter=songs|artists|albums|all`),
  `player`, `next` (radio), `browse` (artist/album). GET only.
- Playback client ladder, in order: **VISIONOS 0.1 → VISIONOS 1.02 →
  ANDROID_VR → TVHTML5_SIMPLY → IOS_PRODUCER** (token-free/no-cipher
  first, progressive muxed last). Returns the best direct audio
  format (`url`, `bitrate`, `mimeType`, `duration`, `expiresAt`,
  winning `client`). Ciphered formats are skipped — no cipher solving.
- Visitor-data bootstrap: one cached attempt to read
  `VISITOR_DATA` / web client version+key from the public YTM page.
  From a blocked IP the page is a stub; defaults are used instead.
- Per-client health cooldown in memory: a bot-blocked client is
  skipped for 5 minutes instead of failing slowly on every track.
- Structured failure, never a bare 500 for the expected case:
  `{ ok:false, error:{ code:'bot_blocked' | 'unavailable' | … } }`
  with HTTP 200; validation errors 400, rate limit 429.
- Strict validation: `videoId` is exactly 11 chars, query ≤ 120
  chars, browse ids are charset/length-checked, quality/filter are
  enums. Timeouts and a 2 MB upstream size cap on every call. Stream
  URLs are only returned for `*.googlevideo.com` / `*.youtube.com`.
- Public InnerTube client keys are constants in the route (the same
  values every InnerTube client ships; not user credentials) and can
  be overridden with `YTM_*_KEY` environment variables.
- Thumbnails are deliberately **not** returned: MJ's rule bans
  YouTube artwork in the UI. Covers come from official iTunes/Deezer
  artwork enrichment, or the placeholder.

### `src/engine/ytmusic.ts` (web client)

- `searchYtMusic`, `resolveYtStream`, `matchYtVideo`, `ytRadio`,
  `ytArtist`, `ytAlbum` over the same-origin route.
- Health state: a `bot_blocked` answer marks YTM unavailable for a
  10-minute session cooldown (transient failures: 30 s), so search
  and playback fall through instantly instead of paying a slow
  failure per track. A success clears the mark.
- Stream URLs are cached per video+quality until shortly before
  their expiry; low-data mode resolves the low bitrate tier.
- Tracks ship with `cover: ''` and **no** verified/official claim:
  the blue badge still requires iTunes/Deezer reference or registry
  proof, exactly as for Saavn/Audius rows.

## Integration

- **Search** (`src/engine/search.ts`): YTM rows merge with
  Saavn/Audius, deduped across sources. The winning row keeps every
  playback route (YTM `ytVideoId` *and* Saavn streams), so playback
  can try YTM first and still fall back. Famous-first ranking,
  registry/AI filtering and official-artwork enrichment are
  unchanged. YTM artist/album shelves merge into the existing shelves
  (dedupe by name). Skipped in low-data mode; bot-blocked searches
  degrade to the previous behaviour and do not mark results degraded.
- **Playback** (`src/store.ts`): downloads/local files keep absolute
  priority. Otherwise, when the track has a `ytVideoId` or
  confidently matches one (exact core title + artist, duration
  within 12 s), the YTM stream is the first candidate, followed by
  the existing ladder (Saavn qualities → fresh re-resolve → alternate
  copies → Audius → one YTM re-resolve). "Unavailable" only appears
  after the whole ladder is exhausted. Skipped for the native
  (Android) player and while the EQ graph is active (googlevideo
  streams are not CORS-clean; EQ would silence them).
- **Radio**: YTM `next` queue when available, existing Saavn
  suggestions otherwise (both start-radio and top-up).
- **Artist/album pages**: YTM browse enrichment first (this fills
  Jul/Adele-type discography gaps when reachable), falling back to
  the existing official-discography page when bot-blocked — never a
  blank page.
- **Downloads**: a pure-YTM track (no preserved Saavn streams)
  resolves a direct stream for the in-app download; bot-blocked
  fails honestly. Existing downloads are untouched.
- **Design**: subtle kinetic touches inside the Apple/Liquid Glass
  identity — artwork-tinted ambient glow/drift in Now Playing,
  springier shelf/card motion, equalizer micro-animation on the
  playing row. No purple, no emoji, no meta copy; all motion stops
  under `prefers-reduced-motion` and in low-data/lite mode.

## What to verify on a real phone

1. Search, playback, radio, artist/album pages behave as before
   (the bot-blocked path) — no slow failures, no "unavailable"
   regressions, covers still official.
2. If YTM ever answers from production: a YTM-sourced song plays
   full-length, radio queues YTM rows, Jul/Adele pages show the
   fuller discography — and background playback of a googlevideo
   stream survives screen-off in the installed PWA.

## Update 2026-12-30 (later): GVS wall probe + official embed rung

Inspired by Metrolist/OuterTune (GPL-3.0, read as reference only),
yt-dlp's PO-token guide and bgutil: plain ANDROID/IOS InnerTube
clients answer OK with direct formats where VISIONOS is bot-blocked,
but their googlevideo URLs hit the **GVS 1 MiB wall** without a PO
token (measured: 206 at byte 0, 403 at 1 MiB and at 75% seek;
`&range=` param does not bypass). PO tokens are platform-bound
(BotGuard web / DroidGuard Android / iOSGuard) and stream URLs are
IP-bound in `sparams`, so a Vercel-minted URL is not a reliable
browser stream. Embedded-player clients (WEB_EMBEDDED_PLAYER,
TVHTML5_SIMPLY_EMBEDDED_PLAYER) returned no streams logged-out.

Implemented instead:
- ANDROID/IOS added at the end of the server ladder, and **every**
  winning format is probe-validated past 1 MiB (`streamWalled`);
  a walled URL is rejected as `bot_blocked` instead of dying
  mid-song. A bot-blocked client is retried once without
  visitorData (a flagged server-minted visitorData can poison it).
- **Official YouTube IFrame embed** (`src/engine/ytEmbed.ts`) as the
  final playback rung in the web player: when no direct stream can
  play a track with a YouTube videoId, the embed plays it from the
  user's own IP — full song, visible player (large in Now Playing,
  small floating otherwise), play/pause/seek/next/repeat wired to
  the store. Limits: ads as served, no background/lock-screen
  guarantee, no EQ/downloads, embed-disabled videos (101/150)
  still surface as unavailable.
