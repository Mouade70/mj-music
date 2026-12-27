# REA Engine Port — Metrolist → MJ Music PWA

Clean-room port: Metrolist (GPL-3.0) was studied as evidence (its
`docs/innertube.md` and module layout, read as plain text). No Metrolist code
was copied; the engine below is an original web implementation of the same
architecture. MJ Music is GPL-3.0, like Metrolist.

## Evidence gathered (2026-12-27)

| Check | Result |
|---|---|
| Metrolist docs | InnerTubeX external lib; search = YouTube Music catalog; playback clients VISIONOS 0.1 tokenless (complete songs), IOS_PRODUCER muxed fallback, web SABR + PO token; queue/radio/next, lyrics providers, library |
| Piped `api.piped.private.coffee` | `search?filter=music_songs` 200 (20 items, CORS `*`), trending 200, but `/streams` extraction fails (bot check); other instances mostly 502/521/dead |
| Invidious | 403 |
| Direct Innertube player (VM) | VISIONOS → `UNPLAYABLE` bot, ANDROID_VR → `LOGIN_REQUIRED` bot, **IOS → `OK`, 5 audio adaptiveFormats with direct URLs** (itag 140 AAC ~131 kbps for Believer), WEB_REMIX → `UNPLAYABLE` |
| Innertube WEB_REMIX search (VM) | 200, `musicResponsiveListItemRenderer` songs shelf — full YouTube Music catalog |
| Innertube suggestions | 200, `music/get_search_suggestions` |
| Audius API | Full streams work (302 → audio) |
| iTunes previews | Banned by product decision (30s previews rejected) |

## Module mapping

| Metrolist module | MJ Music web module | Notes |
|---|---|---|
| InnerTubeX search (YT Music catalog) | `api/search.js` + `src/engine/innertube.ts` | WEB_REMIX `youtubei/v1/search` with songs filter, parsed shelves; Piped `music_songs` fallback; Audius last resort |
| InnerTubeX playback clients | `api/player.js` | Client chain VISIONOS 0.1 → ANDROID_VR → IOS → WEB_REMIX → ANDROID_MUSIC; best audio `adaptiveFormat` (AAC preferred); per-client attempt report |
| Stream extraction fallback (NewPipe/Piped-style) | `src/engine/streamResolver.ts` | `/api/player` → Piped `/streams` instances → Audius title+artist match; honest error, never a preview |
| (web-only problem) IP-bound googlevideo URLs | `api/proxy.js` + player retry | Direct URL first; on refusal, retry through same-origin range proxy (host allowlist) |
| Queue / radio / next (automix) | `src/engine/queue.ts`, `src/engine/store.ts` | Queue + separate shuffle order, repeat off/all/one, radio seeded from artist catalogue + similar songs, auto-extend at queue end |
| Lyrics providers | `src/engine/lyrics.ts` | LRCLIB synced lyrics, tap-to-seek lines |
| Library (liked/playlists/recent) | `src/engine/db.ts` | Dexie/IndexedDB, local-first, no account |
| Player service + MediaSession | `src/engine/store.ts` | Zustand store, HTMLAudio, Media Session metadata/controls |
| Material You UI (Compose) | `src/App.tsx`, `src/styles/app.css` | Metrolist-like shelves/chips/song rows/mini-player/now-playing, refined; dark default, light theme, teal/orange accent, Arabic RTL |
| Home (quick picks, shelves) | `api/trending.js` | Chart queries over the YT Music catalog + Audius independent shelf |

## Known limits

- Playback clients can be bot-flagged depending on the resolving server's IP
  (VISIONOS/ANDROID_VR already are from some IPs; IOS currently works). The
  chain + Piped + Audius fallbacks exist for exactly this.
- No account, so no personalised YT Music home, uploads, or downloads.
- Radio is search-seeded related songs, not the official automix endpoint.
- Age-restricted / region-locked tracks may refuse every client; the UI says
  so honestly instead of substituting a preview.
