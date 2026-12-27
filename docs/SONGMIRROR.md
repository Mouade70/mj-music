# SongMirror integration

[SongMirror](https://github.com/ahnafnafee/songmirror) (MIT) is a
self-hosted Python/Docker playlist-sync service for Spotify, Apple Music,
YouTube Music, Amazon Music, Deezer, TIDAL, Qobuz, Jellyfin and more, with
ISRC-accurate matching. It is a single-owner server app (persistent
SQLite/tokens/scheduler), so it cannot be embedded in this PWA/Vercel.

MJ Music therefore implements its portable subset locally (ideas, not code):
- Import: CSV/TSV, JSON, Apple XML, Takeout, **M3U/M3U8, TXT** files
  (SongMirror/Soundiiz formats), ISRC + duration preserved when present.
- Export: any playlist as **CSV / JSON / M3U8** with ISRC column, ready to
  import into SongMirror, Soundiiz, TuneMyMusic or another service.
- Link import stays via `/api/import` (Spotify/Apple/YouTube/Deezer public
  playlists). No passwords, cookies or tokens are ever requested.

For full scheduled multi-service sync, self-host SongMirror (Docker/Render)
and move playlists between it and MJ Music with the files above.
