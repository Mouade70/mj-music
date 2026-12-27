# Engine Hunt (REA evidence) — MJ Music PWA

Date: 2026-12-27 ~20:27–20:31 UTC. Method (REA skill): evidence-first —
every claim below is from a live `curl` run in this session (search →
stream URL → `Origin: https://mj-music-zeta.vercel.app` CORS check →
HEAD/range GET on the audio), separated from inference. No UI built,
no code changed. iTunes 30s previews: not tested, forbidden by product rule.

## Verdict (one line)

**JioSaavn via public `jiosaavn-api` instances works today, in-browser,
full-length, CORS-open — use it as the primary engine.** Three instances
returned the *original* mainstream catalog (Believer / Shape of You /
Blinding Lights / Perfect) with direct `aac.saavncdn.com` MP4-AAC URLs at
12/48/96/160/320 kbps, `Access-Control-Allow-Origin: *` on both API and
CDN, and range-seekable full files. Audius remains a working but
catalog-poor fallback; Innertube-from-Vercel and Piped extraction are
bot-blocked (re-confirmed live).

## Evidence table

| Candidate | Search works? | Stream URL | CORS (Origin sent) | Full-length proof |
|---|---|---|---|---|
| **saavn.vercel.app** (sumitkolhe/jiosaavn-api, Vercel `bom1`) | ✅ 200, ~0.7–1.1s ×3 repeats, originals first | ✅ `downloadUrl[]` in search result itself | ✅ API `ACAO: *`, OPTIONS 204 `ACAO:*`; CDN `ACAO:*` | Believer `BeXBcbVK`, dur 204s: `_320.mp4` HEAD 200 `audio/mp4`, 8,521,381 B; `_96.mp4` 2,512,656 B; tail range `bytes=-1024` → 206 `Content-Range: bytes 8520357-8521380/8521381` |
| **saavnx.vercel.app** (Itz-Anya/Saavn-Api fork, `bom1`) | ✅ 200, same ids/results | ✅ same `downloadUrl[]` | ✅ `ACAO: *` | Same Believer/Shape/Blinding/Perfect ids + durations as above |
| **jiosaavnsearch-up.vercel.app** (`bom1`) | ✅ 200, same shape | ✅ same | ✅ `ACAO: *` | Same mainstream ids; Kesariya variant id differed (duplicate-catalogue entries exist) |
| saavn.dev | ❌ curl 52 empty reply (root + API, ×2) | — | — | Domain down at test time |
| jio-saavn-api.vercel.app (older sumitkolhe deploy, `bom1`) | ❌ 500 `Unexpected token '<', "<HTML>…"` ×4 | — | `ACAO:*` on error | Upstream HTML not parsed — stale/broken deploy, do not use |
| jiosaavn-api.vercel.app, saavn.me, jiosaavn-api-privatecvc2, saavn-api, jiosaavn-api-ts, api-jiosaavn | ❌ 404 / unrelated WordPress site / 402 DEPLOYMENT_DISABLED / 503 DEPLOYMENT_PAUSED / DEPLOYMENT_NOT_FOUND | — | — | Dead instances |
| **JioSaavn direct** `www.jiosaavn.com/api.php?__call=search.getResults…` (from this VM) | ⚠️ 200 but **geo-filtered**: Believer/Shape/Perfect/Blinding = only karaoke/covers; Hindi originals present (Kesariya `rjkrTnma` 268s) | ⚠️ `more_info.encrypted_media_url` needs DES-ECB decrypt (proven: decrypts to `aac.saavncdn.com/…_96.mp4`; qualities by suffix swap) | ❌ no `ACAO` header → browser-blocked, needs own proxy | Kesariya 268s: `_320` 10,753,516 B, `_96` 3,283,518 B, range 206, `ftypisom` — full file, CDN `ACAO:*` |
| **Audius** `api.audius.co/v1` (baseline) | ✅ 200, `ACAO:*` | ✅ `/v1/tracks/{id}/stream?app_name=…` | ✅ `ACAO:*` | Trending non-gated track: range 206 `audio/mpeg`, `Content-Range: bytes 0-1023/141170187`. But: mainstream search = covers/remixes only (Believer → fingerstyle/remix, 92–213s), and gated tracks stream-403 (`50dvkJY`) |
| **Piped** api.piped.private.coffee | ✅ search 200 `music_songs`, `ACAO:*`, Believer 205s | ❌ `/streams/7wtfhZwyrcc` 500 NewPipe `Could not get any stream` | ✅ `ACAO:*` | No stream. Other instances: kavin 521, adminforge 410, reallyaweso.me 502, api.piped.yt empty reply, leptons 502 |
| **Innertube** (MJ's own live `/api/player`, Vercel IP) | (catalog search already known working) | ❌ 502, all clients bot-blocked: VISIONOS HTTP 400, ANDROID_VR/IOS/WEB_REMIX `LOGIN_REQUIRED` "Sign in to confirm you're not a bot", ANDROID_MUSIC `LOGIN_REQUIRED` | n/a (own API) | No stream from datacenter IP — confirms prior finding |
| Harmony / RiMusic / InnerTune / OuterTune / SimpMusic / ViMusic / Musify | Native apps, not web APIs (inference from project docs/search): all are Innertube/YouTube clients running on the *user's device IP*, which is exactly why they work there and fail from Vercel + browser CORS | — | — | No reusable browser engine; their architecture = the Innertube route already tested |

### Key mechanism (observed, not guessed)

- Working Saavn instances all run in Vercel region **`bom1` (Mumbai)**
  (`X-Vercel-Id: …::bom1::…`); direct `api.php` from this VM returned a
  geo-filtered catalogue (covers only for Western hits). Inference: the
  India-region egress is what unlocks the original English catalogue.
  **Any self-hosted copy must pin function region `bom1`** and be
  re-verified after deploy; a default-region deploy may silently return
  karaoke-only results like the direct call did.
- Stream URLs are plain, unsigned, non-expiring-looking CDN links
  (`https://aac.saavncdn.com/{bucket}/{hash}_{quality}.mp4`) with
  `Accept-Ranges: bytes` + `ACAO: *` → `<audio>` element plays/seeks
  directly, no proxy, no `crossOrigin` attribute needed for playback.
- Catalogue limits (observed): Arabic/Algerian coverage is weak —
  `Tamally Maak Amr Diab` → covers/remasters only; `Wegz`, `Fairuz` →
  no originals; `Cheb Khaled` → `Didi` (Khaled, 302s, arabic) exists.
  English + Hindi/Bollywood are strong. Duplicate entries for the same
  song (multiple ids, same duration) are common → dedupe/match-score.
- Suggestions endpoint works but quality is loose (Believer →
  "Baby" Justin Bieber first) → use as radio seed only with filtering,
  or keep existing radio logic.

## Chosen engine + exact API (implement this)

Primary: race/fallback over the three live instances (identical shape):

```
https://saavn.vercel.app
https://saavnx.vercel.app
https://jiosaavnsearch-up.vercel.app
```

Endpoints verified live (all GET, all `ACAO: *`):

| Endpoint | Use |
|---|---|
| `GET /api/search/songs?query={q}&page=0&limit={n}` | Song search **with stream URLs inline** — no second resolve call |
| `GET /api/search?query={q}` | Global: `data.topQuery/songs/albums/artists/playlists` (`title` not `name` here) |
| `GET /api/search/albums?query=&limit=` · `/api/search/artists?query=&limit=` | Album/artist shelves |
| `GET /api/songs/{id}` | Re-resolve one song (`data` is an **array**) |
| `GET /api/songs/{id}/suggestions?limit={n}` | Radio seed (filter hard) |

Response shape (search songs, verified keys):

```jsonc
{ "success": true,
  "data": { "total": 141, "start": -2, "results": [ {
    "id": "BeXBcbVK", "name": "Believer", "type": "song",
    "year": "2018", "releaseDate": null, "duration": 204,   // seconds
    "label": "Kid Ina Korner / Interscope", "explicitContent": false,
    "playCount": 95056576, "language": "english",
    "hasLyrics": false, "lyricsId": null,
    "url": "https://www.jiosaavn.com/song/believer/Mg0zcxdSYXg",
    "copyright": "℗ 2017 KIDinaKORNER/Interscope Records",
    "album": { "id": "13435951", "name": "Evolve", "url": "…" },
    "artists": { "primary": [{ "id": "599452", "name": "Imagine Dragons",
                 "role": "primary_artists", "image": [/*50/150/500*/],
                 "type": "artist", "url": "…" }],
                 "featured": [], "all": [/*…*/] },
    "image": [ { "quality": "50x50",  "url": "https://c.saavncdn.com/…-50x50.jpg" },
               { "quality": "150x150", "url": "…-150x150.jpg" },
               { "quality": "500x500", "url": "…-500x500.jpg" } ],
    "downloadUrl": [ { "quality": "12kbps",  "url": "https://aac.saavncdn.com/248/…_12.mp4" },
                     { "quality": "48kbps",  "url": "…_48.mp4" },
                     { "quality": "96kbps",  "url": "…_96.mp4" },
                     { "quality": "160kbps", "url": "…_160.mp4" },
                     { "quality": "320kbps", "url": "…_320.mp4" } ]
  } ] } }
```

Implementation notes:

1. Pick `160kbps` default (320 on good connection / user setting);
   never 12/48 except data-saver. `duration` is seconds, already numeric.
2. Map to existing `Track`: `name→title`, `artists.primary[].name→artist`,
   `image[2].url→cover`, `downloadUrl→streamUrl`, keep `id` as
   `saavnId` (source: `'saavn'`) so queue/library persist re-resolvable ids.
3. Two integration options, in order of preference:
   a. **Saavn as primary catalogue+engine** for search/home (simplest,
      one call = playable), YTM catalogue only where Saavn is weak.
   b. **Saavn as resolver** behind existing YTM search: query
      `"{title} {artist}"`, reuse existing `matchScore` (title tokens +
      artist + duration ±5s, penalise cover/remix/karaoke/lofi/nightcore
      unless in original title), require score threshold, else fall through.
      Option (a) avoids match failures; (b) keeps YTM metadata quality.
      Hybrid: (a) for playback search, (b) as fallback for YTM-sourced rows.
4. Instance failover: try instances in order with ~6s timeout each,
   cache last-good in memory; treat `success:false`/500/empty as failure.
   Responses carry `Cache-Control: s-maxage=300` — browser/CDN caching helps.
5. **Self-host to de-risk** (public instances can die like saavn.dev did):
   deploy open-source `sumitkolhe/jiosaavn-api` (the code behind
   saavn.vercel.app, per its `Author`/`Github` headers) as MJ's own
   Vercel project or `api/saavn/*` functions, **function region `bom1`**,
   then re-run the Believer/Shape/Kesariya checks above against it before
   switching primary. Keep public instances as fallback either way.
6. Honesty/legal: unofficial API, not a licensed catalogue — same
   disclaimer class as current README; do not market as licensed.

## Fallback chain (recommended order)

1. **JioSaavn instances** (saavn.vercel.app → saavnx → jiosaavnsearch-up;
   later: own bom1 self-host first) — full songs, mainstream + Bollywood.
2. **Audius** confident match (existing scorer; skip `is_stream_gated`) —
   independent catalogue.
3. **Innertube `/api/player`** (existing) — only if a client un-blocks;
   cheap to keep in the race, currently 502 bot-blocked.
4. **Piped `/streams`** (existing list) — currently all dead/blocked;
   keep only private.coffee, drop the 410/502/521 instances.
5. **YouTube embed** (existing last resort) — full song on user's IP.
6. Honest error. **Never** a 30s preview.

## What could not be established

- Long-term stability/rate limits of the public instances (3 repeats OK;
  no load test done — another reason to self-host).
- Whether a fresh self-host in `bom1` reproduces the unfiltered catalogue
  (strongly implied by region evidence, must verify post-deploy).
- Arabic-catalogue depth beyond the spot checks above (looks weak).
- Playback inside Mouade's actual phone browser (CDN CORS + range +
  `audio/mp4` AAC are all standard; still needs his real-device test).
