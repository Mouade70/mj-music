# Credits & third-party licenses

MJ Music is GPL-3.0-only. The third-party assets and libraries below are
used under their own licenses. Service names and brand icons belong to
their respective owners and appear in MJ Music only to identify where a
playlist is imported from or sent to (nominative use). MJ Music is not
affiliated with, sponsored or endorsed by any of these services.

## Brand icons — Simple Icons

- Package: `simple-icons` (npm), version 16.42.0
- License: CC0-1.0 (the icon set itself; trademarks remain their owners')
- Source: https://simpleicons.org
- Used for: Spotify, Apple Music, YouTube Music, Deezer, TIDAL marks in
  the import wizard and TuneMyMusic destination picker (`src/brands.tsx`,
  tree-shaken named imports — only the five used paths ship).
- Amazon Music and TuneMyMusic are **not** in Simple Icons (Amazon marks
  were removed from the set; TuneMyMusic was never included), so MJ Music
  shows a neutral monogram tile for them instead of a faked logo.
- Deezer's brand purple is intentionally not used (no purple in the MJ
  UI); its mark is shown white on black, an identity Deezer also ships.

## Loading spinners — svg-spinners

- By Utkarsh Verma (n3r4zzurr0), license MIT
- Source: https://github.com/n3r4zzurr0/svg-spinners
- Used for: `180-ring-with-bg` (search/import/download/TuneMyMusic
  loading) and `bars-scale-middle` (lyrics loading), vendored verbatim
  in `src/components/spinners/` and inlined via Vite `?raw` imports in
  `src/components/anim.tsx` so they inherit `currentColor`.

## Animation player — lottie-web

- Package: `lottie-web` (npm), version 5.13.0 (light build)
- License: MIT
- Source: https://github.com/airbnb/lottie-web
- Loaded with a dynamic `import()` so the player (~55 KB gzip) is a
  separate lazy chunk, fetched only when an empty/success/loading
  animation first renders. Reduced-motion users get a static frame.

## Lottie animations

- `src/components/anim/music.json` — "Music animation" by **Yogesh
  Neware**, from LottieFiles:
  https://lottiefiles.com/free-animation/music-animation-e2k4pDXupy
  Free to use under the **Lottie Simple License**
  (https://help.lottiefiles.com/animation-licensing-basics-), which
  allows commercial use and distribution as part of a product;
  attribution is not required but encouraged — this credit is that
  attribution. Used unmodified as the search-loading animation.
- `src/components/anim/empty.json`, `success.json` — authored for
  MJ Music (empty-search magnifier, success check draw-on),
  GPL-3.0-only with the project.

## Other libraries already in the app

See `package.json`. Notable: React (MIT), Dexie (Apache-2.0), Zustand
(MIT), `@creativoma/liquid-glass` (MIT), Vite (MIT). Music data,
streams, artwork and lyrics come from third-party services (JioSaavn
API instances, Audius, iTunes/Deezer catalogues, LRCLIB, TuneMyMusic) —
see the in-app Privacy Policy (`src/legal.ts`) for what is sent where.

## Vivi Music — feature patterns (clean-room)

- Source studied: https://github.com/vivizzz007/vivi-music (GPL-3.0),
  README feature list only. No Vivi code, icons, or assets were copied;
  the following ideas were reimplemented from scratch for MJ Music
  (itself GPL-3.0-only): switchable player layouts (Apple / Expressive),
  animated canvas backdrop, dynamic accent colour from artwork,
  simple + advanced (custom-band) equalizer, and library backup/restore.

## ListenBrainz / MusicBrainz / Wikidata — open recommendation data

- ListenBrainz Labs similar-artists/similar-recordings, popularity and
  sitewide stats: https://listenbrainz.org — open data by the MetaBrainz
  Foundation (CC0). Used via public APIs, no key, no user identity sent
  (artist/track names only).
- MusicBrainz artist search (MBID resolution): https://musicbrainz.org —
  core data CC0.
- Wikidata P434 (MusicBrainz ID) fallback resolution:
  https://www.wikidata.org — CC0.
- No client code was copied from Navidrome/Spotube/Metrolist or any other
  player; the provider-abstraction pattern was reimplemented clean-room.

## LastWave — engine patterns (clean-room)

- Source studied: https://github.com/Clash-Projects/LastWave-Native
  (GPL-3.0; MJ Music is GPL-3.0-only). Read as reference only: no
  LastWave code, assets, or text were copied. The following ideas
  were reimplemented from scratch for the MJ Music web app:
  YouTube Music InnerTube search (WEB_REMIX) with song/artist/album
  filters, the playback client ladder (VISIONOS 0.1 → VISIONOS 1.02
  → ANDROID_VR → TVHTML5_SIMPLY → IOS_PRODUCER), visitor-data
  bootstrap, per-client health cooldown, radio via the `next`
  endpoint, artist/album browse, and kinetic player touches
  (artwork-tinted ambient glow, equalizer micro-animation).
  See docs/LASTWAVE_ENGINE.md for what was built and its measured
  limits (datacenter-IP bot-blocking).

## Nuclear / OpenSpot — playback patterns (clean-room)

- Nuclear (https://github.com/nukeop/nuclear, AGPL-3.0) and OpenSpot
  Music (https://github.com/BlackHatDevX/openspot-music-app, MIT)
  were studied as references only; no code or assets were copied.
  Reimplemented ideas: provider stream-candidate resolution with a
  verified-candidate cache (a stream that proved playable is
  remembered and evicted on failure), resolving/preloading the
  next queue track's stream while the current one plays, and
  client/provider rotation with per-provider cooldown instead of
  one fixed source. See docs/PLAYBACK_INSPIRATION.md.

## Invidious / YouTube.js / BgUtils — exact-video playback

- iv-org/invidious (AGPL-3.0): public instances' API is used as a
  service to resolve exact-video audio; no Invidious code is copied
  into MJ Music.
- LuanRT/YouTube.js (`youtubei.js`, MIT) and LuanRT/BgUtils
  (`bgutils-js`, MIT): studied and measured live for PO-token
  playback; not bundled, because server-minted stream URLs are
  IP-bound/GVS-walled for browser playback (see
  docs/PLAYBACK_INSPIRATION.md).
