# Playback engine inspiration — Nuclear & OpenSpot (clean-room)

Studied 2026-12-30 as references only; no code copied from either.

## Nuclear (nukeop/nuclear, AGPL-3.0, Tauri + React)
- Metadata and streaming are separate provider layers; a track is
  resolved to stream *candidates* by providers, then the best
  candidate is verified/played. A wrong first candidate can be
  replaced and the verified choice remembered.
- Queue-first pipeline: resolution happens ahead of playback, not
  only at the moment a track starts.
- Adopted in MJ: exact-video (Invidious) candidates are cached for
  30 min after a successful resolve (`mj-inv-urls-v1`), evicted the
  moment playback of that URL fails, and the next queue track's
  exact-video audio is resolved + preloaded while the current
  track plays (`preloadNext` in src/store.ts).

## OpenSpot Music (BlackHatDevX/openspot-music-app, MIT, React/RN)
- One shared streaming core across surfaces; provider/client
  rotation with fallbacks instead of a single fixed endpoint;
  background playback and offline downloads as first-class paths.
- Adopted in MJ: parallel provider racing with hard budgets and
  per-provider cooldown (YTM player vs Invidious instances), AAC
  preference for reliable mobile start, and a start watchdog that
  rotates to the next candidate/embed when a stream starves at
  0:00 instead of fake-playing.

## Limits
- MJ is a web PWA: no yt-dlp/local proxy (Nuclear desktop) and no
  native background service (OpenSpot mobile). The official
  YouTube embed remains the last rung, visible while playing,
  minimized to PiP outside Now Playing and hidden when paused.

## Exact-video engine (2026-12-30, Adele wrong-song fix)

- Studied/tested live: LuanRT/YouTube.js (`youtubei.js` 18.3.0,
  MIT) + LuanRT/BgUtils (`bgutils-js` 4.0.3, MIT) PO-token minting,
  and iv-org/invidious + invidious-companion (AGPL-3.0, API used as
  a service; no code copied from any of them).
- Measured: YouTube.js + a minted WebPO token returns Adele
  "Set Fire to the Rain" (uJdu4Lfy8aI) OK, but the googlevideo URL
  is IP-bound — 206 at byte 0, 403 past 1 MiB (GVS wall) — so a
  server-resolved InnerTube URL cannot play from the user's
  browser. Invidious `ipbypass` audio for the same videoId answers
  206 at 2 MiB from a different IP: that is the playable route.
- Root cause of "wrong song": the simplified engine played a
  track's direct Saavn copy before its verified ytVideoId; Saavn's
  same-title Adele copy is a wrong/tribute recording.
- Adopted: exact-video-first playback (Invidious audio -> official
  embed -> direct copy only as last resort), InnerTube player race
  removed from the play path, and a same-origin
  `/api/ytmusic?action=audio` resolver CDN-cached for 25 min so
  repeat exact-video plays skip the ~3s instance resolve.
