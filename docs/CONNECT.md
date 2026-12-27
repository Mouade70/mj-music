# Connect Deezer (official OAuth)

Import → **Connect Accounts** (also in Settings). Deezer needs your own
free developer application; paste its Application ID in the app. Redirect
URI, exactly:

```
https://mj-music-zeta.vercel.app/
```

## Deezer — OAuth implicit flow (no secret in the browser)

Perms: `basic_access,email,offline_access,manage_library,listening_history`.
Docs: https://developers.deezer.com/api/oauth

Deezer's code flow needs the app secret, which must never ship in a PWA,
so MJ uses `response_type=token` (token returns in the URL fragment).
`api.deezer.com` sends no CORS headers, so user reads use Deezer's JSONP
output directly from the browser.

1. developers.deezer.com/myapps → create an application (free).
2. Set **Redirect URL after authentication** to the URI above exactly.
3. Copy the **Application ID** into MJ Music → Connect.

Imports: your playlists (each or all), Favorite Tracks, Listening History.

## Spotify — no account connect

Spotify account connect was removed. Public Spotify playlist links still
import directly in Import (paste the link), and TuneMyMusic share links
import/export without any account. No IDs to paste for Spotify.

## Privacy

The Deezer Application ID and token live only in this browser's
`localStorage`, are sent only to Deezer, and **Disconnect** erases the
token. No password is ever asked for. Matched songs play as full streams;
songs that cannot be matched are counted honestly, never faked.
