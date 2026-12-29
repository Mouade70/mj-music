// Official artwork: iTunes/Apple first (1000x1000), Deezer official
// fallback, NEVER YouTube thumbnails. A cover is replaced only on a
// confident artist + title/album match, so a same-named song by someone
// else can never steal artwork. Artwork only: previews are never read.
import type { Album, Artist, Track } from '../types';
import { LruCache } from './cache';
import { coreTitle, norm, primaryArtist, stringSimilarity } from './text';

export const isYouTubeThumb = (url = '') =>
  /(^|\.)ytimg\.com|youtube\.com\/(vi|vi_webp)\/|i\.ytimg|img\.youtube/i.test(url);
export const isAppleArt = (url = '') => /mzstatic\.com/i.test(url);
export const isDeezerArt = (url = '') => /dzcdn\.net|deezer\.com/i.test(url);
export const isOfficialArt = (url = '') => isAppleArt(url) || isDeezerArt(url);
/** iTunes artworkUrl100 -> same asset at 1000x1000. */
export const upscaleAppleArt = (url = '') =>
  url.replace(/\/\d+x\d+bb\.(jpg|png)/i, '/1000x1000bb.$1');
/**
 * Same official artwork at display size. Covers are stored at 1000px
 * (Now Playing quality), but a 44px row decoding a 1000px JPEG for
 * every row is the main scroll-jank source on phones. Apple/Deezer/
 * Saavn CDNs all encode the size in the URL, so rewrite it per use.
 */
export function sizedArt(url = '', px = 400): string {
  if (!url) return url;
  const n = Math.max(60, Math.min(1000, Math.round(px)));
  if (isAppleArt(url)) return url.replace(/\/\d+x\d+bb\.(jpg|png)/i, `/${n}x${n}bb.$1`);
  if (isDeezerArt(url)) return url.replace(/\/\d+x\d+-/, `/${n}x${n}-`);
  if (/saavncdn\.com/i.test(url)) return url.replace(/-\d+x\d+\.(jpg|png)/i, `-${n}x${n}.$1`);
  return url;
}
/** Strip a YouTube thumbnail immediately (placeholder beats wrong art). */
export const stripYouTubeThumb = (url = '') => (isYouTubeThumb(url) ? '' : url);

const cache = new LruCache<string, string | null>({ maxEntries: 800, ttlMs: 24 * 60 * 60_000 });
// Persist resolved artwork URLs across reloads: re-resolving every
// cover through iTunes/Deezer on each cold start was seconds of work
// for URLs that never change.
const ART_LS = 'mj-artwork-v1';
let artLoaded = false; let artSaveTimer: ReturnType<typeof setTimeout> | null = null;
function loadArtCache(): void {
  if (artLoaded) return; artLoaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(ART_LS) || '{}') as Record<string, string | null>;
    for (const [k, v] of Object.entries(raw)) cache.set(k, v);
  } catch { /* miss */ }
}
function saveArtCache(): void {
  if (artSaveTimer || typeof localStorage === 'undefined') return;
  artSaveTimer = setTimeout(() => {
    artSaveTimer = null;
    try {
      localStorage.setItem(ART_LS, JSON.stringify(Object.fromEntries(cache.entries().slice(-500))));
    } catch { /* quota: memory cache still works */ }
  }, 500);
}
const inflight = new Map<string, Promise<string | null>>();
let generation = 0;
export function clearArtworkCache(): void { generation++; cache.clear(); inflight.clear(); try { localStorage.removeItem(ART_LS); } catch { /* ignore */ } }

/* eslint-disable @typescript-eslint/no-explicit-any */
async function fetchJson(url: string, ms = 8000): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally { clearTimeout(timer); }
}
function deezerJsonp(url: string, ms = 8000): Promise<any> {
  return new Promise((resolve, reject) => {
    const cb = `__mjDeezerArt${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const script = document.createElement('script');
    const timer = setTimeout(() => { cleanup(); reject(new Error('timeout')); }, ms);
    const cleanup = () => { clearTimeout(timer); delete (window as any)[cb]; script.remove(); };
    (window as any)[cb] = (data: any) => { cleanup(); resolve(data); };
    script.onerror = () => { cleanup(); reject(new Error('unreachable')); };
    script.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
    document.head.appendChild(script);
  });
}
const deezerGet = (url: string) =>
  typeof document !== 'undefined' ? deezerJsonp(url) : fetchJson(url);

interface Want { title: string; artist: string; album?: string; duration?: number }
interface Row { title: string; artist: string; album?: string; art: string; duration?: number }

/** Confidence a catalogue row is the same recording/album. -1 = no. */
export function artworkMatchScore(want: Want, row: Row): number {
  if (!row.art || isYouTubeThumb(row.art)) return -1;
  const wt = coreTitle(want.title), gt = coreTitle(row.title);
  const wa = primaryArtist(want.artist), ga = primaryArtist(row.artist);
  if (!wt || !wa || !gt || !ga) return -1;
  let score = 0;
  if (gt === wt) score += 50;
  else if (gt.startsWith(wt) || wt.startsWith(gt)) score += 36;
  else {
    const sim = stringSimilarity(gt, wt);
    // Transliteration variants (Tamally/Tamly Maak) with exact artist.
    if (sim >= 0.82 && ga === wa) score += 34;
    else return -1;
  }
  if (ga === wa) score += 50;
  else if (ga.includes(wa) || wa.includes(ga)) score += 34;
  else return -1;
  if (want.album && row.album) {
    const a = coreTitle(want.album), b = coreTitle(row.album);
    if (a && a === b) score += 16;
    else if (a && b && stringSimilarity(a, b) >= 0.85) score += 8;
  }
  if (want.duration && row.duration) {
    const d = Math.abs(want.duration - row.duration);
    if (d <= 3) score += 10;
    else if (d > 15) score -= 30;
  }
  return score >= 84 ? score : -1;
}
const bestOf = (want: Want, rows: Row[]) => {
  let best: { score: number; art: string } | null = null;
  for (const r of rows) {
    const s = artworkMatchScore(want, r);
    if (s >= 0 && (!best || s > best.score)) best = { score: s, art: r.art };
  }
  return best?.art ?? null;
};
const cleanTerm = (s: string) => s.replace(/\([^)]*\)|\[[^\]]*\]/g, '').trim();

async function itunesArt(want: Want): Promise<string | null> {
  const term = `${cleanTerm(want.title)} ${want.artist.split(',')[0].trim()}`;
  const json = await fetchJson('https://itunes.apple.com/search?' + new URLSearchParams({
    term, media: 'music', entity: 'song', limit: '10',
  }));
  const rows: Row[] = (json.results || []).map((r: any) => ({
    title: r.trackName || '', artist: r.artistName || '', album: r.collectionName,
    art: upscaleAppleArt(r.artworkUrl100 || ''),
    duration: r.trackTimeMillis ? r.trackTimeMillis / 1000 : undefined,
  }));
  const hit = bestOf(want, rows);
  if (hit) return hit;
  // Album-level: title may be a transliteration variant, album is exact.
  if (want.album) {
    const aj = await fetchJson('https://itunes.apple.com/search?' + new URLSearchParams({
      term: `${cleanTerm(want.album)} ${want.artist.split(',')[0].trim()}`,
      media: 'music', entity: 'album', limit: '6',
    }));
    return bestOf({ title: want.album, artist: want.artist },
      (aj.results || []).map((r: any) => ({
        title: r.collectionName || '', artist: r.artistName || '',
        art: upscaleAppleArt(r.artworkUrl100 || ''),
      })));
  }
  return null;
}
async function deezerArt(want: Want): Promise<string | null> {
  const q = `artist:"${want.artist.split(',')[0].trim()}" track:"${cleanTerm(want.title)}"`;
  const json = await deezerGet(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=10`);
  if (json?.error) return null;
  return bestOf(want, (json.data || []).map((r: any) => ({
    title: r.title || '', artist: r.artist?.name || '', album: r.album?.title,
    art: r.album?.cover_xl || r.album?.cover_big || '', duration: r.duration,
  })));
}

function lookup(want: Want): Promise<string | null> {
  loadArtCache();
  const key = `${coreTitle(want.title)}|${primaryArtist(want.artist)}|${coreTitle(want.album || '')}`;
  if (cache.has(key)) return Promise.resolve(cache.get(key) ?? null);
  const pending = inflight.get(key);
  if (pending) return pending;
  const gen = generation;
  let job!: Promise<string | null>;
  job = (async () => {
    try {
      const art = (await itunesArt(want).catch(() => null)) ??
        (await deezerArt(want).catch(() => null));
      if (gen === generation) { cache.set(key, art); saveArtCache(); }
      return art;
    } finally { if (inflight.get(key) === job) inflight.delete(key); }
  })();
  inflight.set(key, job);
  return job;
}

async function pool<T>(items: T[], fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(4, items.length) }, worker));
}

/**
 * Replace every cover with official iTunes 1000px art (Deezer fallback)
 * on a confident artist+title/album match. YouTube thumbs are removed
 * even when no official match exists; other covers stay only as a last
 * resort so the UI never goes blank offline.
 */
export async function enrichArtwork<T extends Track>(tracks: T[]): Promise<T[]> {
  const out = tracks.map((t) => isYouTubeThumb(t.cover) ? { ...t, cover: '' } : t);
  await pool(out, async (t, i) => {
    if (!t.title || !t.artist || t.source === 'local') return;
    if (isAppleArt(t.cover) && /1000x1000/.test(t.cover)) return;
    if (isAppleArt(t.cover)) { out[i] = { ...t, cover: upscaleAppleArt(t.cover) }; return; }
    const art = await lookup(t);
    if (art && art !== t.cover) out[i] = { ...t, cover: art };
  });
  return out;
}

/** Albums: iTunes album art first, Deezer album fallback. */
export async function enrichAlbumArtwork<T extends Album>(albums: T[]): Promise<T[]> {
  const out = albums.map((a) => isYouTubeThumb(a.cover) ? { ...a, cover: '' } : a);
  await pool(out, async (a, i) => {
    if (!a.name || !a.artist) return;
    if (isAppleArt(a.cover)) { out[i] = { ...a, cover: upscaleAppleArt(a.cover) }; return; }
    const want = { title: a.name, artist: a.artist, album: a.name };
    const art = await lookup(want);
    if (art) out[i] = { ...a, cover: art };
  });
  return out;
}

/** Artists: Deezer official picture_xl (iTunes has no artist image). */
export async function enrichArtistArtwork<T extends Artist>(artists: T[]): Promise<T[]> {
  const out = artists.map((a) => isYouTubeThumb(a.cover) ? { ...a, cover: '' } : a);
  loadArtCache();
  await pool(out, async (a, i) => {
    if (!a.name || isDeezerArt(a.cover)) return;
    const akey = `artist:${primaryArtist(a.name)}`;
    if (cache.has(akey)) { const hit = cache.get(akey); if (hit) out[i] = { ...a, cover: hit }; return; }
    try {
      const json = await deezerGet(
        `https://api.deezer.com/search/artist?q=${encodeURIComponent(a.name)}&limit=5`);
      const hit = (json.data || []).find((r: any) =>
        r.name && primaryArtist(r.name) === primaryArtist(a.name));
      const art = hit?.picture_xl || hit?.picture_big || '';
      if (art && !/default|placeholder/i.test(art)) { out[i] = { ...a, cover: art }; cache.set(akey, art); saveArtCache(); }
    } catch { /* keep existing */ }
  });
  return out;
}

/** Prefer an already-fetched official reference cover (iTunes > Deezer). */
export function officialRefCover(
  track: Track,
  refs: { title: string; artist: string; album?: string; cover: string; duration?: number; source?: string }[],
): string | null {
  const sorted = [...refs].sort((a, b) =>
    (a.source === 'itunes' ? 0 : 1) - (b.source === 'itunes' ? 0 : 1));
  return bestOf(track, sorted.map((r) => ({
    title: r.title, artist: r.artist, album: r.album, duration: r.duration,
    art: isAppleArt(r.cover) ? upscaleAppleArt(r.cover) : r.cover,
  })));
}
export { norm };
