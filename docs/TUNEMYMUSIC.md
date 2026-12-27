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
