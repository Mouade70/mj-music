// Ready collaborative-filtering graphs, no key required by default:
// - Deezer public API /search/artist + /artist/{id}/related (JSONP: the
//   public endpoints send no CORS header, output=jsonp is the documented
//   workaround). Related artists come from Deezer's listening graph.
// - ListenBrainz Labs similar-artists (open listening graph, no key) —
//   real multi-user collaborative filtering, see listenbrainz.ts.
// - Last.fm artist.getSimilar / track.getSimilar when the user pastes a
//   free Last.fm API key in Settings (localStorage only, never synced).
// Both fail soft to [] — recommendations must never break on a graph outage.

import { listenbrainzSimilarArtists } from './listenbrainz';
import { fetchWithTimeout } from './timeout';

const cache = new Map<string, { at: number; value: string[] }>();
const TTL = 6 * 3600_000;

function cached(key: string): string[] | null {
  const hit = cache.get(key);
  return hit && Date.now() - hit.at < TTL ? hit.value : null;
}
function store(key: string, value: string[]): string[] {
  if (cache.size > 120) cache.clear();
  cache.set(key, { at: Date.now(), value });
  return value;
}

let jsonpSeq = 0;
function jsonp<T>(url: string, timeoutMs = 6000): Promise<T> {
  return new Promise((resolve, reject) => {
    const cb = `__mj_deezer_${Date.now()}_${jsonpSeq++}`;
    const script = document.createElement('script');
    const timer = setTimeout(() => { cleanup(); reject(new Error('timeout')); }, timeoutMs);
    const cleanup = () => {
      clearTimeout(timer);
      delete (window as unknown as Record<string, unknown>)[cb];
      script.remove();
    };
    (window as unknown as Record<string, unknown>)[cb] = (data: T) => { cleanup(); resolve(data); };
    script.onerror = () => { cleanup(); reject(new Error('jsonp')); };
    script.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
    document.head.appendChild(script);
  });
}

interface DeezerArtist { id: number; name: string }
interface DeezerList<T> { data?: T[] }

/** Deezer related artists for a name (collaborative graph, keyless). */
export async function deezerRelatedArtists(artist: string, limit = 8): Promise<string[]> {
  const key = `dz:${artist.toLowerCase()}`;
  const hit = cached(key);
  if (hit) return hit.slice(0, limit);
  try {
    const found = await jsonp<DeezerList<DeezerArtist>>(
      `https://api.deezer.com/search/artist?q=${encodeURIComponent(artist)}&limit=1`);
    const id = found.data?.[0]?.id;
    if (!id) return store(key, []);
    const rel = await jsonp<DeezerList<DeezerArtist>>(
      `https://api.deezer.com/artist/${id}/related?limit=20`);
    const names = (rel.data || []).map((a) => a.name).filter(Boolean);
    return store(key, names).slice(0, limit);
  } catch {
    return [];
  }
}

export const lastfmKey = () => {
  try { return localStorage.getItem('mj-lastfm-key') || ''; } catch { return ''; }
};

async function lastfm(params: Record<string, string>): Promise<unknown> {
  const key = lastfmKey();
  if (!key) return null;
  const qs = new URLSearchParams({ ...params, api_key: key, format: 'json', autocorrect: '1' });
  const res = await fetchWithTimeout(`https://ws.audioscrobbler.com/2.0/?${qs}`, {}, 9_000);
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

/** Last.fm similar artists (only with the user's free key). */
export async function lastfmSimilarArtists(artist: string, limit = 8): Promise<string[]> {
  const key = `lf:a:${artist.toLowerCase()}`;
  const hit = cached(key);
  if (hit) return hit.slice(0, limit);
  try {
    const data = await lastfm({ method: 'artist.getsimilar', artist, limit: '20' }) as
      { similarartists?: { artist?: { name: string; match?: string }[] } } | null;
    const names = (data?.similarartists?.artist || [])
      .filter((a) => Number(a.match || 0) >= 0.3)
      .map((a) => a.name).filter(Boolean);
    return store(key, names).slice(0, limit);
  } catch {
    return [];
  }
}

/** Last.fm similar track titles as "title artist" search seeds. */
export async function lastfmSimilarTracks(artist: string, title: string, limit = 10): Promise<string[]> {
  const key = `lf:t:${artist.toLowerCase()}|${title.toLowerCase()}`;
  const hit = cached(key);
  if (hit) return hit.slice(0, limit);
  try {
    const data = await lastfm({ method: 'track.getsimilar', artist, track: title, limit: '20' }) as
      { similartracks?: { track?: { name: string; artist?: { name: string }; match?: string }[] } } | null;
    const seeds = (data?.similartracks?.track || [])
      .filter((t) => Number(t.match || 0) >= 0.25 && t.artist?.name)
      .map((t) => `${t.name} ${t.artist!.name}`);
    return store(key, seeds).slice(0, limit);
  } catch {
    return [];
  }
}

/** Related artists from every available graph, deduped, seed excluded. */
export async function relatedArtists(artist: string, limit = 8): Promise<string[]> {
  const [lb, dz, lf] = await Promise.all([
    listenbrainzSimilarArtists(artist, limit),
    deezerRelatedArtists(artist, limit),
    lastfmSimilarArtists(artist, limit),
  ]);
  const seen = new Set([artist.toLowerCase()]);
  const out: string[] = [];
  for (const name of [...lb, ...lf, ...dz]) {
    const k = name.toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(name);
    if (out.length >= limit) break;
  }
  return out;
}
