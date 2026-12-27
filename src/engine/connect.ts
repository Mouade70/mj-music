// Deezer account connector (official OAuth implicit flow).
// Deezer's code flow needs the app secret, which must never ship in a PWA,
// so the browser flow returns the token in the URL fragment instead.
//   Perms: basic_access,email,offline_access,manage_library,listening_history
//   Docs: developers.deezer.com/api/oauth
//   api.deezer.com sends no CORS headers, so user reads use Deezer's own
//   JSONP output (output=jsonp) directly from the browser.
// The Application ID and token live only in this browser's localStorage
// and are sent only to Deezer. Disconnect erases the token.

import type { ImportedList, ImportItem } from './importer';

export const REDIRECT_URI = 'https://mj-music-zeta.vercel.app/';
export const DEEZER_PERMS =
  'basic_access,email,offline_access,manage_library,listening_history';

const K = {
  deezerId: 'mj-connect-deezer-app-id',
  deezerTok: 'mj-connect-deezer-token',
  pending: 'mj-connect-pending',
  notice: 'mj-connect-notice',
};

// Spotify connect was removed — erase anything it stored in this browser.
try {
  localStorage.removeItem('mj-connect-spotify-client-id');
  localStorage.removeItem('mj-connect-spotify-token');
} catch { /* storage unavailable */ }

interface Token { access: string; expiresAt: number }

const ls = () => localStorage;
export const getAppId = () => ls().getItem(K.deezerId) || '';
export const setAppId = (v: string) => ls().setItem(K.deezerId, v.trim());

function getToken(): Token | null {
  try {
    const raw = ls().getItem(K.deezerTok);
    return raw ? (JSON.parse(raw) as Token) : null;
  } catch { return null; }
}
function setToken(t: Token | null) {
  if (t) ls().setItem(K.deezerTok, JSON.stringify(t)); else ls().removeItem(K.deezerTok);
}
export const isConnected = () => {
  const t = getToken();
  return !!t && (t.expiresAt === 0 || t.expiresAt > Date.now());
};
export const disconnect = () => setToken(null);
export const takeNotice = () => {
  const n = sessionStorage.getItem(K.notice);
  if (n) sessionStorage.removeItem(K.notice);
  return n;
};

function randomString(len = 24): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const buf = new Uint8Array(len);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => chars[b % chars.length]).join('');
}

export function deezerAuthUrl(appId: string, state: string): string {
  const q = new URLSearchParams({
    app_id: appId, redirect_uri: REDIRECT_URI, perms: DEEZER_PERMS,
    response_type: 'token', state,
  });
  return `https://connect.deezer.com/oauth/auth.php?${q}`;
}

export async function beginConnect(): Promise<void> {
  const id = getAppId();
  if (!id) throw new Error('missing-app-id');
  const state = randomString(24);
  sessionStorage.setItem(K.pending, JSON.stringify({ p: 'deezer', state }));
  location.href = deezerAuthUrl(id, state);
}

/** Run once on app load. Returns true when an OAuth redirect was handled. */
export async function handleOAuthCallback(): Promise<boolean> {
  const pendingRaw = sessionStorage.getItem(K.pending);
  if (!pendingRaw) return false;
  const url = new URL(location.href);
  const frag = new URLSearchParams(location.hash.replace(/^#/, ''));
  const fragToken = frag.get('access_token');
  const error = url.searchParams.get('error') || frag.get('error');
  if (!fragToken && !error) return false;
  let pending: { p: string; state: string };
  try { pending = JSON.parse(pendingRaw); } catch { return false; }
  sessionStorage.removeItem(K.pending);
  if (pending.p !== 'deezer') return false;
  const clean = () => history.replaceState(null, '', location.pathname);
  const state = url.searchParams.get('state') || frag.get('state');
  if (error) { sessionStorage.setItem(K.notice, 'deezer:denied'); clean(); return true; }
  if (state && state !== pending.state) {
    sessionStorage.setItem(K.notice, 'deezer:state-mismatch'); clean(); return true;
  }
  if (!fragToken) { sessionStorage.setItem(K.notice, 'deezer:failed'); clean(); return true; }
  const expires = Number(frag.get('expires') || 0);
  setToken({
    access: fragToken,
    // offline_access tokens report expires=0 (no expiry)
    expiresAt: expires > 0 ? Date.now() + expires * 1000 : 0,
  });
  sessionStorage.setItem(K.notice, 'deezer:connected');
  clean();
  return true;
}

export interface RemotePlaylist { id: string; name: string; count: number }

/* ---------------- Deezer reads (JSONP: no CORS on api.deezer.com) ---------------- */

let jsonpSeq = 0;
function deezerJsonp(path: string): Promise<any> {
  const t = getToken();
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
        if (data.error.code === 300) { setToken(null); reject(new Error('expired')); }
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
