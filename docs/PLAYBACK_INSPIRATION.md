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
