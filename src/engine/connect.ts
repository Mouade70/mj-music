// Official Spotify / Deezer account connectors (free developer apps).
//
// Spotify: Authorization Code + PKCE in the browser — no client secret.
//   Scopes: playlist-read-private playlist-read-collaborative
//           user-library-read user-top-read
//   Docs: developer.spotify.com/documentation/web-api/tutorials/code-pkce-flow
//   Note (2026): a development-mode app's owner needs Spotify Premium and
//   only the owner + up to 5 allowlisted users can use it, else HTTP 403.
// Deezer: OAuth implicit flow (response_type=token) — Deezer's code flow
//   needs the app secret, which must never ship in a PWA, so the browser
//   flow returns the token in the URL fragment instead.
//   Perms: basic_access,email,offline_access,manage_library,listening_history
//   Docs: developers.deezer.com/api/oauth
//   api.deezer.com sends no CORS headers, so user reads use Deezer's own
//   JSONP output (output=jsonp) directly from the browser.
//
// Tokens and Client IDs live only in this browser's localStorage and are
// sent only to Spotify / Deezer themselves. Disconnect erases them.

import type { ImportedList, ImportItem } from './importer';

export const REDIRECT_URI = 'https://mj-music-zeta.vercel.app/';
// Mouade's Spotify app Client ID (public identifier, not a secret — PKCE
// flow uses no secret). Prefilled in the connect panel, still editable.
export const DEFAULT_SPOTIFY_CLIENT_ID = '47c83ebd962c449f9c27404248393dcc';
export const SPOTIFY_SCOPES =
  'playlist-read-private playlist-read-collaborative user-library-read user-top-read';
export const DEEZER_PERMS =
  'basic_access,email,offline_access,manage_library,listening_history';

export type Provider = 'spotify' | 'deezer';

const K = {
  spotifyId: 'mj-connect-spotify-client-id',
  spotifyTok: 'mj-connect-spotify-token',
  deezerId: 'mj-connect-deezer-app-id',
  deezerTok: 'mj-connect-deezer-token',
  pending: 'mj-connect-pending',
  notice: 'mj-connect-notice',
};

interface Token { access: string; refresh?: string; expiresAt: number }

const ls = () => localStorage;
export const getClientId = (p: Provider) => {
  const stored = ls().getItem(p === 'spotify' ? K.spotifyId : K.deezerId);
  if (stored !== null) return stored; // user value wins, even if cleared
  return p === 'spotify' ? DEFAULT_SPOTIFY_CLIENT_ID : '';
};
export const setClientId = (p: Provider, v: string) =>
  ls().setItem(p === 'spotify' ? K.spotifyId : K.deezerId, v.trim());

function getToken(p: Provider): Token | null {
  try {
    const raw = ls().getItem(p === 'spotify' ? K.spotifyTok : K.deezerTok);
    return raw ? (JSON.parse(raw) as Token) : null;
  } catch { return null; }
}
function setToken(p: Provider, t: Token | null) {
  const key = p === 'spotify' ? K.spotifyTok : K.deezerTok;
  if (t) ls().setItem(key, JSON.stringify(t)); else ls().removeItem(key);
}
export const isConnected = (p: Provider) => {
  const t = getToken(p);
  return !!t && (t.expiresAt === 0 || t.expiresAt > Date.now() || !!t.refresh);
};
export const disconnect = (p: Provider) => setToken(p, null);
export const takeNotice = () => {
  const n = sessionStorage.getItem(K.notice);
  if (n) sessionStorage.removeItem(K.notice);
  return n;
};

/* ---------------- PKCE helpers (exported for unit tests) ---------------- */

export function randomString(len = 64): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => chars[b % chars.length]).join('');
}

export function base64Url(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function pkceChallenge(verifier: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64Url(new Uint8Array(digest));
}

export function spotifyAuthUrl(clientId: string, challenge: string, state: string): string {
  const q = new URLSearchParams({
    client_id: clientId, response_type: 'code', redirect_uri: REDIRECT_URI,
    scope: SPOTIFY_SCOPES, code_challenge_method: 'S256',
    code_challenge: challenge, state,
  });
  return `https://accounts.spotify.com/authorize?${q}`;
}

export function deezerAuthUrl(appId: string, state: string): string {
  const q = new URLSearchParams({
    app_id: appId, redirect_uri: REDIRECT_URI, perms: DEEZER_PERMS,
    response_type: 'token', state,
  });
  return `https://connect.deezer.com/oauth/auth.php?${q}`;
}

/* ---------------- connect / callback ---------------- */

export async function beginConnect(p: Provider): Promise<void> {
  const id = getClientId(p);
  if (!id) throw new Error('missing-client-id');
  const state = randomString(24);
  if (p === 'spotify') {
    const verifier = randomString(64);
    sessionStorage.setItem(K.pending, JSON.stringify({ p, state, verifier }));
    location.href = spotifyAuthUrl(id, await pkceChallenge(verifier), state);
  } else {
    sessionStorage.setItem(K.pending, JSON.stringify({ p, state }));
    location.href = deezerAuthUrl(id, state);
  }
}

/** Run once on app load. Returns true when an OAuth redirect was handled. */
export async function handleOAuthCallback(): Promise<boolean> {
  const pendingRaw = sessionStorage.getItem(K.pending);
  if (!pendingRaw) return false;
  const url = new URL(location.href);
  const frag = new URLSearchParams(location.hash.replace(/^#/, ''));
  const code = url.searchParams.get('code');
  const fragToken = frag.get('access_token');
  const error = url.searchParams.get('error') || frag.get('error');
  if (!code && !fragToken && !error) return false;

  let pending: { p: Provider; state: string; verifier?: string };
  try { pending = JSON.parse(pendingRaw); } catch { return false; }
  sessionStorage.removeItem(K.pending);
  const clean = () => history.replaceState(null, '', location.pathname);
  const state = url.searchParams.get('state') || frag.get('state');
  if (error) { sessionStorage.setItem(K.notice, `${pending.p}:denied`); clean(); return true; }
  if (state && state !== pending.state) {
    sessionStorage.setItem(K.notice, `${pending.p}:state-mismatch`); clean(); return true;
  }
  try {
    if (pending.p === 'spotify' && code && pending.verifier) {
      const res = await fetch('https://accounts.spotify.com/api/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: getClientId('spotify'), grant_type: 'authorization_code',
          code, redirect_uri: REDIRECT_URI, code_verifier: pending.verifier,
        }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.access_token) throw new Error('token');
      setToken('spotify', {
        access: j.access_token, refresh: j.refresh_token,
        expiresAt: Date.now() + (j.expires_in || 3600) * 1000,
      });
    } else if (pending.p === 'deezer' && fragToken) {
      const expires = Number(frag.get('expires') || 0);
      setToken('deezer', {
        access: fragToken,
        // offline_access tokens report expires=0 (no expiry)
        expiresAt: expires > 0 ? Date.now() + expires * 1000 : 0,
      });
    } else throw new Error('callback');
    sessionStorage.setItem(K.notice, `${pending.p}:connected`);
  } catch {
    sessionStorage.setItem(K.notice, `${pending.p}:failed`);
  }
  clean();
  return true;
}

async function spotifyAccess(): Promise<string> {
  const t = getToken('spotify');
  if (!t) throw new Error('not-connected');
  if (t.expiresAt > Date.now() + 60_000) return t.access;
  if (!t.refresh) { setToken('spotify', null); throw new Error('expired'); }
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: getClientId('spotify'), grant_type: 'refresh_token',
      refresh_token: t.refresh,
    }),
  });
  const j = await res.json().catch(() => null);
  if (!res.ok || !j?.access_token) { setToken('spotify', null); throw new Error('expired'); }
  const next: Token = {
    access: j.access_token, refresh: j.refresh_token || t.refresh,
    expiresAt: Date.now() + (j.expires_in || 3600) * 1000,
  };
  setToken('spotify', next);
  return next.access;
}

/* ---------------- Spotify reads ---------------- */

/* eslint-disable @typescript-eslint/no-explicit-any */
async function spotifyGet(path: string): Promise<any> {
  const token = await spotifyAccess();
  const res = await fetch(path.startsWith('http') ? path : `https://api.spotify.com/v1${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (res.status === 401) { setToken('spotify', null); throw new Error('expired'); }
  if (res.status === 403) throw new Error('spotify-403');
  if (!res.ok) throw new Error(`spotify-${res.status}`);
  return res.json();
}

async function spotifyPages(first: string, cap = 2000): Promise<any[]> {
  const out: any[] = [];
  let next: string | null = first;
  while (next && out.length < cap) {
    const page = await spotifyGet(next);
    out.push(...(page.items || []));
    next = page.next || null;
  }
  return out;
}

const spotifyItem = (tr: any): ImportItem | null => {
  if (!tr?.name) return null;
  return {
    title: tr.name,
    artist: (tr.artists || []).map((a: any) => a?.name).filter(Boolean).join(', ') || 'Unknown artist',
    album: tr.album?.name,
    isrc: tr.external_ids?.isrc,
    duration: tr.duration_ms ? Math.round(tr.duration_ms / 1000) : undefined,
  };
};

export interface RemotePlaylist { id: string; name: string; count: number }

export async function spotifyPlaylists(): Promise<RemotePlaylist[]> {
  const items = await spotifyPages('/me/playlists?limit=50');
  return items.filter((p) => p?.id).map((p) => ({
    id: p.id, name: p.name || 'Spotify playlist',
    count: p.items?.total ?? p.tracks?.total ?? 0,
  }));
}

export async function spotifyPlaylistItems(pl: RemotePlaylist): Promise<ImportedList> {
  let rows: any[];
  try {
    rows = await spotifyPages(`/playlists/${pl.id}/items?limit=100`);
  } catch {
    rows = await spotifyPages(`/playlists/${pl.id}/tracks?limit=100`);
  }
  const items = rows.map((r) => spotifyItem(r?.item ?? r?.track)).filter(Boolean) as ImportItem[];
  return { name: pl.name, items };
}

export async function spotifyLiked(): Promise<ImportedList> {
  const rows = await spotifyPages('/me/tracks?limit=50');
  const items = rows.map((r) => spotifyItem(r?.track)).filter(Boolean) as ImportItem[];
  return { name: 'Spotify Liked Songs', items };
}

export async function spotifyTop(): Promise<ImportedList> {
  const page = await spotifyGet('/me/top/tracks?limit=50&time_range=medium_term');
  const items = (page.items || []).map(spotifyItem).filter(Boolean) as ImportItem[];
  return { name: 'Spotify Top Tracks', items };
}

/* ---------------- Deezer reads (JSONP: no CORS on api.deezer.com) ---------------- */

let jsonpSeq = 0;
function deezerJsonp(path: string): Promise<any> {
  const t = getToken('deezer');
  if (!t) return Promise.reject(new Error('not-connected'));
  return new Promise((resolve, reject) => {
    const cb = `__mjDz${Date.now()}_${jsonpSeq++}`;
    const script = document.createElement('script');
    const sep = path.includes('?') ? '&' : '?';
    script.src = `https://api.deezer.com${path}${sep}access_token=${encodeURIComponent(t.access)}&output=jsonp&callback=${cb}`;
    const timer = setTimeout(() => { cleanup(); reject(new Error('deezer-timeout')); }, 20_000);
    const cleanup = () => {
      clearTimeout(timer);
      delete (window as any)[cb];
      script.remove();
    };
    (window as any)[cb] = (data: any) => {
      cleanup();
      if (data?.error) {
        if (data.error.code === 300) { setToken('deezer', null); reject(new Error('expired')); }
        else reject(new Error(data.error.message || 'deezer-error'));
      } else resolve(data);
    };
    script.onerror = () => { cleanup(); reject(new Error('deezer-network')); };
    document.head.appendChild(script);
  });
}

async function deezerPages(path: string, cap = 2000): Promise<any[]> {
  const out: any[] = [];
  let index = 0;
  for (;;) {
    const sep = path.includes('?') ? '&' : '?';
    const page = await deezerJsonp(`${path}${sep}limit=100&index=${index}`);
    const data = page.data || [];
    out.push(...data);
    if (!page.next || !data.length || out.length >= cap) break;
    index += data.length;
  }
  return out;
}

const deezerItem = (tr: any): ImportItem | null => {
  if (!tr?.title) return null;
  return {
    title: tr.title, artist: tr.artist?.name || 'Unknown artist',
    album: tr.album?.title, isrc: tr.isrc,
    duration: tr.duration || undefined,
  };
};

export async function deezerPlaylists(): Promise<RemotePlaylist[]> {
  const rows = await deezerPages('/user/me/playlists');
  return rows.filter((p) => p?.id).map((p) => ({
    id: String(p.id), name: p.title || 'Deezer playlist', count: p.nb_tracks ?? 0,
  }));
}

export async function deezerPlaylistItems(pl: RemotePlaylist): Promise<ImportedList> {
  const rows = await deezerPages(`/playlist/${pl.id}/tracks`);
  const items = rows.map(deezerItem).filter(Boolean) as ImportItem[];
  return { name: pl.name, items };
}

export async function deezerFavorites(): Promise<ImportedList> {
  const rows = await deezerPages('/user/me/tracks');
  const items = rows.map(deezerItem).filter(Boolean) as ImportItem[];
  return { name: 'Deezer Favorite Tracks', items };
}

export async function deezerHistory(): Promise<ImportedList> {
  const rows = await deezerPages('/user/me/history');
  const seen = new Set<string>();
  const items: ImportItem[] = [];
  for (const r of rows) {
    const item = deezerItem(r);
    const key = `${item?.title}|${item?.artist}`.toLowerCase();
    if (item && !seen.has(key)) { seen.add(key); items.push(item); }
  }
  return { name: 'Deezer Listening History', items };
}
