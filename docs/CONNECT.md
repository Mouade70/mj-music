# Connect Spotify / Deezer (official OAuth)

Import → **Connect Accounts** (also in Settings). Each service needs your
own free developer app; paste its ID in the app. Redirect URI for both,
exactly:

```
https://mj-music-zeta.vercel.app/
```

## Spotify — Authorization Code + PKCE (no secret)

Scopes: `playlist-read-private playlist-read-collaborative
user-library-read user-top-read`.
Docs: https://developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow

1. developer.spotify.com/dashboard → Create app (free).
2. App settings → Redirect URIs → add the URI above exactly.
3. The **Client ID** is prefilled in MJ Music (editable) → tap Connect.

Honest limit (Spotify policy, 2026): a development-mode app's **owner needs
Spotify Premium**, and only the owner + up to 5 allowlisted users can use
it; anyone else gets HTTP 403 after signing in. The app itself is free.

Imports: your playlists (private + collaborative, each or all), Liked
Songs, Top Tracks. ISRC + duration are carried into matching.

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

## Privacy

Client IDs and tokens live only in this browser's `localStorage`, are sent
only to Spotify/Deezer themselves, and **Disconnect** erases the token.
No password is ever asked for. Matched songs play as full streams; songs
that cannot be matched are counted honestly, never faked.
