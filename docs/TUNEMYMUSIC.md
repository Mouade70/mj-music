# TuneMyMusic integration

Researched 2026-12-28 from official sources:

- **REST API** — `POST https://api.tunemymusic.com/v2/api/share-music`,
  Bearer key. "API keys are included with Premium" (paid); verified
  `401` without a key. https://www.tunemymusic.com/developers/api
- **MCP server (free, no account)** — `https://api.tunemymusic.com/v2/mcp`,
  tool `create_playlist_link`. https://www.tunemymusic.com/mcp
  Verified live: `initialize`, `tools/list`, and `tools/call` returned a
  real `https://www.tunemymusic.com/share/…` page; CORS reflects the
  caller's origin, so the PWA can call it directly.

## In MJ Music

- Playlist page → **Send to TuneMyMusic**: sends title/artist/album/ISRC
  to the official MCP endpoint and shows the share link (copy/open).
  Anyone opening it can add the playlist to Spotify, Apple Music,
  YouTube Music, Deezer, TIDAL and 20+ services.
- Import page → **TuneMyMusic** section: deep link to transfer between
  services there, export CSV/TXT, then import the file here (ISRC-aware
  matching already in `importer.ts`).

No API key, account, password or cookie is used or stored. If Mouade
later buys TuneMyMusic Premium, the REST API can replace the MCP call
behind the same button.

## Direct, free, zero-setup (2026-12-28)
- MCP tools/list full: `create_playlist_link` (noauth) + `get_my_account`
  (OAuth account.read — plan/billing only, not usable zero-setup).
- **Import**: paste a public `tunemymusic.com/share/…` link in Import —
  `/api/import` reads the public share page tracklist (verified live with
  share/ATkmfiw6eb → Believer, Dernière danse). No account, no key.
- **Send**: playlist button (playlists) + Favorites button (liked_songs).
- Still impossible free/direct: transferring between signed-in service
  accounts — that happens on TuneMyMusic's own page after opening the
  share link, or via Premium REST API. No public embed/widget or URL
  prefill parameters found on official surfaces.

## Destination flow (2026-12-28)
Share pages have **no documented destination URL parameter** and send **no
callback** — MJ cannot detect choosing Spotify / "My library" inside
TuneMyMusic. Verified real: localized share pages exist
(`tunemymusic.com/ar/share/…`, HTTP 200), used when MJ language is Arabic.
After creating a link MJ now shows a destination picker (Spotify, Apple
Music, YouTube Music, Deezer, TIDAL, Amazon Music): tapping one records
the choice in MJ (`mj-tmm-last`) and opens the share page; Arabic step
guidance explains login → My library → add there, honestly states MJ sees
nothing back, and a "تم، رجعت" button imports the playlist into the MJ
library locally as `<name> · <destination>` (deduped by name).

## Official method audit (2026-12-28)
Read developers/api + /mcp in full and tools/list live. Official method:
REST share-music (Premium key) or MCP create_playlist_link (free noauth)
→ share page → user chooses destination service on TuneMyMusic's page.
No destination parameter, no callback in either surface.
Fixes applied to match schema precisely: MCP initialize handshake +
notifications/initialized before tools/call; conversation_ref stored and
passed back; description field sent; ISRC now included for liked_songs too.
Verified live: REST 401 without key; MCP call returned share/8piLb8yv1R
with conversation_ref; share page 200.
