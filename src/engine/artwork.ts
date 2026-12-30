// Official artwork: iTunes/Apple first (1000x1000), Deezer official
// fallback, NEVER YouTube thumbnails. A cover is replaced only on a
// confident artist + title/album match, so a same-named song by someone
// else can never steal artwork. Artwork only: previews are never read.
import type { Album, Artist, Track } from '../types';
import { LruCache } from './cache';
import { cleanArtistName, coreTitle, norm, primaryArtist, stringSimilarity } from './text';
import { isLowDataActive, lightArtPx } from './lowdata';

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
  // Low-data: serve the light tier of the same official artwork
  // (rows 160->96, cards 400->200, heroes 700/800->320).
  const n = Math.max(60, Math.min(1000, Math.round(lightArtPx(px, isLowDataActive()))));
  if (isAppleArt(url)) return url.replace(/\/\d+x\d+bb\.(jpg|png)/i, `/${n}x${n}bb.$1`);
  if (isDeezerArt(url)) return url.replace(/\/\d+x\d+-/, `/${n}x${n}-`);
  if (/saavncdn\.com/i.test(url)) {
    // Saavn CDN only serves 50/150/500 — rewriting to 160/400/700 404s
    // and the row shows a placeholder (the "some songs have no cover" bug).
    const snap = isLowDataActive() ? (n <= 100 ? 50 : 150) : n <= 100 ? 50 : n <= 300 ? 150 : 500;
    return url.replace(/-\d+x\d+\.(jpg|png)/i, `-${snap}x${snap}.$1`);
  }
  return url;
}
/** Strip a YouTube thumbnail immediately (placeholder beats wrong art). */
export const stripYouTubeThumb = (url = '') => (isYouTubeThumb(url) ? '' : url);

const cache = new LruCache<string, string | null>({ maxEntries: 800, ttlMs: 24 * 60 * 60_000 });
// Persist resolved artwork URLs across reloads: re-resolving every
// cover through iTunes/Deezer on each cold start was seconds of work
// for URLs that never change.
const ART_LS = 'mj-artwork-v2';
const ART_POS_TTL = 30 * 24 * 60 * 60_000;
const ART_NEG_TTL = 6 * 60 * 60_000; // misses retry same day, never forever
const artStamp = new Map<string, number>();
let artLoaded = false; let artSaveTimer: ReturnType<typeof setTimeout> | null = null;
function loadArtCache(): void {
  if (artLoaded) return; artLoaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(ART_LS) || '{}') as Record<string, { v: string | null; at: number }>;
    const now = Date.now();
    for (const [k, e] of Object.entries(raw)) {
      if (!e || typeof e.at !== 'number') continue;
      if (now - e.at > (e.v ? ART_POS_TTL : ART_NEG_TTL)) continue; // expired: re-resolve
      cache.set(k, e.v); artStamp.set(k, e.at);
    }
    try { localStorage.removeItem('mj-artwork-v1'); } catch { /* v1 negatives never expired */ }
  } catch { /* miss */ }
}
function saveArtCache(): void {
  if (artSaveTimer || typeof localStorage === 'undefined') return;
  artSaveTimer = setTimeout(() => {
    artSaveTimer = null;
    try {
      localStorage.setItem(ART_LS, JSON.stringify(Object.fromEntries(cache.entries().slice(-500).map(([k, v]) => [k, { v, at: artStamp.get(k) ?? Date.now() }]))));
    } catch { /* quota: memory cache still works */ }
  }, 500);
}
const inflight = new Map<string, Promise<string | null>>();
const saavnInflight = new Map<string, Promise<string | null>>();
let generation = 0;
export function clearArtworkCache(): void {
  generation++;
  cache.clear(); artStamp.clear(); inflight.clear(); saavnInflight.clear();
  if (artSaveTimer) { clearTimeout(artSaveTimer); artSaveTimer = null; }
  try { localStorage.removeItem(ART_LS); } catch { /* ignore */ }
}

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
const HONORIFIC = new Set(['cheb', 'chaba', 'cheba', 'el', 'al', 'haj', 'hadj', 'dj', 'mc', 'the']);
const translit = (t: string) => t.split(' ').map((w) =>
  ['el', 'al', 'il', 'ul'].includes(w) ? 'al'
  : w.replace(/ou/g, 'u').replace(/oo/g, 'u').replace(/ee/g, 'i')
      .replace(/ph/g, 'f').replace(/q/g, 'k').replace(/(.)\1+/g, '$1')).join(' ');
const artistTokens = (a: string) => primaryArtist(a).split(' ').filter((w) => w && !HONORIFIC.has(w));
export function artworkMatchScore(want: Want, row: Row): number {
  if (!row.art || isYouTubeThumb(row.art)) return -1;
  const wt = coreTitle(want.title), gt = coreTitle(row.title);
  const wa = primaryArtist(want.artist), ga = primaryArtist(row.artist);
  if (!wt || !wa || !gt || !ga) return -1;
  let score = 0;
  if (gt === wt || translit(gt) === translit(wt)) score += 50;
  else if (gt.startsWith(wt) || wt.startsWith(gt)) score += 38;
  else {
    const sim = Math.max(stringSimilarity(gt, wt), stringSimilarity(translit(gt), translit(wt)));
    // Transliteration variants (Tamally/Tamly, Nour/Noor El Ain).
    // Artist check below still has to pass, so a similar title by
    // someone else can never steal the cover.
    if (sim >= 0.7) score += Math.round(40 * sim);
    else return -1;
  }
  if (ga === wa) score += 50;
  else {
    const wTok = artistTokens(want.artist), gTok = artistTokens(row.artist);
    const subset = (a: string[], b: string[]) => a.length > 0 && a.every((w) => b.includes(w));
    // "Cheb Khaled" vs "Khaled", "Amr Diab" vs "Amr Diab & ..." credits.
    if (subset(wTok, gTok) || subset(gTok, wTok)) score += 46;
    else if (ga.includes(wa) || wa.includes(ga)) score += 36;
    else if (stringSimilarity(ga, wa) >= 0.86) score += 34;
    else return -1;
  }
  if (want.album && row.album) {
    const a = coreTitle(want.album), b = coreTitle(row.album);
    if (a && a === b) score += 16;
    else if (a && b && stringSimilarity(a, b) >= 0.85) score += 8;
  }
  if (want.duration && row.duration) {
    const d = Math.abs(want.duration - row.duration);
    if (d <= 3) score += 10;
    else if (d > 60) score -= 25; // different recording (live/extended)
    else if (d > 15) score -= 10; // version drift must not kill exact match
  }
  return score >= 80 ? score : -1;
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

async function itunesSearch(term: string, entity: string, country?: string): Promise<Row[]> {
  const params: Record<string, string> = { term, media: 'music', entity, limit: '25' };
  if (country) params.country = country;
  const json = await fetchJson('https://itunes.apple.com/search?' + new URLSearchParams(params));
  return (json.results || []).map((r: any) => ({
    title: entity === 'album' ? (r.collectionName || '') : (r.trackName || ''),
    artist: r.artistName || '', album: r.collectionName,
    art: upscaleAppleArt(r.artworkUrl100 || ''),
    duration: r.trackTimeMillis ? r.trackTimeMillis / 1000 : undefined,
  }));
}
async function itunesArt(want: Want): Promise<string | null> {
  const artist = want.artist.split(',')[0].trim();
  const term = `${cleanTerm(want.title)} ${artist}`;
  // US catalogue misses much Maghrebi/Arabic/French repertoire
  // (Soolking, Khaled "C'est la vie"); FR covers it. EG for Arabic script.
  const countries: (string | undefined)[] = [undefined, 'FR'];
  if (/[\u0600-\u06FF]/.test(want.title + want.artist)) countries.push('EG', 'DZ');
  for (const c of countries) {
    const hit = bestOf(want, await itunesSearch(term, 'song', c));
    if (hit) return hit;
  }
  if (want.album) {
    for (const c of countries.slice(0, 2)) {
      const hit = bestOf({ title: want.album, artist: want.artist },
        await itunesSearch(`${cleanTerm(want.album)} ${artist}`, 'album', c));
      if (hit) return hit;
    }
  }
  return null;
}
async function deezerArt(want: Want): Promise<string | null> {
  const artist = want.artist.split(',')[0].trim();
  // Plain search first: field syntax artist:"" track:"" returns nothing
  // for apostrophes/variants ("C'est la vie", Soolking "Dalida").
  for (const q of [`${artist} ${cleanTerm(want.title)}`,
    `artist:"${artist}" track:"${cleanTerm(want.title)}"`]) {
    const json = await deezerGet(`https://api.deezer.com/search?q=${encodeURIComponent(q)}&limit=25`);
    if (json?.error) continue;
    const hit = bestOf(want, (json.data || []).map((r: any) => ({
      title: r.title || '', artist: r.artist?.name || '', album: r.album?.title,
      art: r.album?.cover_xl || r.album?.cover_big || '', duration: r.duration,
    })));
    if (hit) return hit;
  }
  if (want.album) {
    const json = await deezerGet(
      `https://api.deezer.com/search/album?q=${encodeURIComponent(`${artist} ${cleanTerm(want.album)}`)}&limit=10`);
    if (!json?.error) return bestOf({ title: want.album, artist: want.artist },
      (json.data || []).map((r: any) => ({
        title: r.title || '', artist: r.artist?.name || '',
        art: r.cover_xl || r.cover_big || '',
      })));
  }
  return null;
}
const SAAVN_INSTANCES = ['https://saavn.vercel.app', 'https://saavnx.vercel.app'];
/** Last resort when iTunes/Deezer have nothing and the track has no cover
 *  at all: Saavn catalogue art (never YouTube). Placeholder only after this. */
async function saavnArt(want: Want): Promise<string | null> {
  const q = encodeURIComponent(`${cleanTerm(want.title)} ${want.artist.split(',')[0].trim()}`);
  for (const base of SAAVN_INSTANCES) {
    try {
      const json = await fetchJson(`${base}/api/search/songs?query=${q}&limit=10`);
      const rows: Row[] = (json?.data?.results || []).map((r: any) => ({
        title: r.name || '', artist: (r.artists?.primary || []).map((a: any) => a.name).join(', '),
        album: r.album?.name, duration: Number(r.duration) || undefined,
        art: (r.image || []).slice(-1)[0]?.url || '',
      }));
      const hit = bestOf(want, rows);
      if (hit) return hit;
    } catch { /* next instance */ }
  }
  return null;
}

function lookup(want: Want, needCover = false): Promise<string | null> {
  loadArtCache();
  const key = `${coreTitle(want.title)}|${primaryArtist(want.artist)}|${coreTitle(want.album || '')}`;
  if (cache.has(key)) {
    const hit = cache.get(key) ?? null;
    if (hit || !needCover) return Promise.resolve(hit);
    // Cached miss but this track has NO cover: one Saavn attempt,
    // deduped across concurrent enrichments, and a failed attempt
    // refreshes the negative stamp so it is not retried every enrich.
    const pendingSaavn = saavnInflight.get(key);
    if (pendingSaavn) return pendingSaavn;
    const gen = generation;
    let job!: Promise<string | null>;
    job = saavnArt(want).then((art) => {
      if (gen === generation) { cache.set(key, art); artStamp.set(key, Date.now()); saveArtCache(); }
      return art;
    }).catch(() => {
      if (gen === generation) { artStamp.set(key, Date.now()); saveArtCache(); } // throttle retries
      return null;
    }).finally(() => { if (saavnInflight.get(key) === job) saavnInflight.delete(key); });
    saavnInflight.set(key, job);
    return job;
  }
  const pending = inflight.get(key);
  if (pending) return pending;
  const gen = generation;
  let job!: Promise<string | null>;
  job = (async () => {
    let errors = 0;
    const attempt = async (fn: () => Promise<string | null>) => {
      try { return await fn(); } catch { errors++; return null; }
    };
    const art = (await attempt(() => itunesArt(want))) ??
      (await attempt(() => deezerArt(want))) ??
      (needCover ? await attempt(() => saavnArt(want)) : null);
    // A network failure is not a catalogue miss: never cache it as one.
    if (gen === generation && (art || errors === 0)) {
      cache.set(key, art); artStamp.set(key, Date.now()); saveArtCache();
    }
    return art;
  })().finally(() => { if (inflight.get(key) === job) inflight.delete(key); });
  inflight.set(key, job);
  return job;
}

async function pool<T>(items: T[], fn: (item: T, i: number) => Promise<void>): Promise<void> {
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(isLowDataActive() ? 2 : 4, items.length) }, worker));
}

/**
 * Replace every cover with official iTunes 1000px art (Deezer fallback)
 * on a confident artist+title/album match. YouTube thumbs are removed
 * even when no official match exists; other covers stay only as a last
 * resort so the UI never goes blank offline.
 */
export async function enrichArtwork<T extends Track>(tracks: T[]): Promise<T[]> {
  const out = tracks.map((t) => isYouTubeThumb(t.cover) ? { ...t, cover: '' } : t);
  // Never block first paint on artwork lookups: whatever resolved in
  // 2.5s ships, the rest keeps its existing cover/placeholder.
  await Promise.race([pool(out, async (t, i) => {
    if (!t.title || !t.artist || t.source === 'local') return;
    if (isAppleArt(t.cover) && /1000x1000/.test(t.cover)) return;
    if (isAppleArt(t.cover)) { out[i] = { ...t, cover: upscaleAppleArt(t.cover) }; return; }
    // Low-data: an existing (non-YouTube) cover stays, served light by
    // sizedArt — no iTunes/Deezer lookup chain per row. Lookups still
    // run when there is NO cover at all, so nothing goes blank.
    if (isLowDataActive() && t.cover) return;
    const art = await lookup(t, !t.cover);
    if (art && art !== t.cover) out[i] = { ...t, cover: art };
  }), new Promise((r) => setTimeout(r, isLowDataActive() ? 1200 : 2500))]);
  return out;
}

/** Albums: iTunes album art first, Deezer album fallback. */
export async function enrichAlbumArtwork<T extends Album>(albums: T[]): Promise<T[]> {
  const out = albums.map((a) => isYouTubeThumb(a.cover) ? { ...a, cover: '' } : a);
  const job = pool(out, async (a, i) => {
    if (!a.name || !a.artist) return;
    if (isAppleArt(a.cover)) { out[i] = { ...a, cover: upscaleAppleArt(a.cover) }; return; }
    // Deezer official cover is already official artwork: re-resolving
    // it through iTunes->Deezer->Saavn held Adele "21" hostage.
    if (isDeezerArt(a.cover)) return;
    if (isLowDataActive() && a.cover) return; // keep existing, serve light
    const want = { title: a.name, artist: a.artist, album: a.name };
    const art = await lookup(want, !a.cover);
    if (art) out[i] = { ...a, cover: art };
  });
  // Artwork never blocks a page: whatever resolved in time ships,
  // the rest keeps its existing cover. (This used to await the full
  // iTunes->Deezer->Saavn lookup chain, up to ~40s on a slow phone.)
  await Promise.race([job, new Promise((r) => setTimeout(r, isLowDataActive() ? 1200 : 2500))]);
  return out;
}

/** Artists: Deezer official picture_xl (iTunes has no artist image). */
export async function enrichArtistArtwork<T extends Artist>(artists: T[]): Promise<T[]> {
  const out = artists.map((a) => ({ ...a, name: cleanArtistName(a.name),
    cover: isYouTubeThumb(a.cover) || /artist-default|default-music/i.test(a.cover) ? '' : a.cover }));
  loadArtCache();
  const gen = generation;
  const job = pool(out, async (a, i) => {
    if (!a.name || isDeezerArt(a.cover)) return;
    if (isLowDataActive() && a.cover) return; // existing picture, served light
    const akey = `artist:${primaryArtist(a.name)}`;
    if (cache.has(akey)) { const hit = cache.get(akey); if (hit) out[i] = { ...a, cover: hit }; return; }
    try {
      const json = await deezerGet(
        `https://api.deezer.com/search/artist?q=${encodeURIComponent(a.name)}&limit=5`);
      const hit = (json.data || []).find((r: any) =>
        r.name && primaryArtist(r.name) === primaryArtist(a.name));
      const art = hit?.picture_xl || hit?.picture_big || '';
      if (art && !/default|placeholder/i.test(art)) { out[i] = { ...a, cover: art }; if (gen === generation) { cache.set(akey, art); artStamp.set(akey, Date.now()); saveArtCache(); } }
    } catch { /* keep existing */ }
  });
  // Similar-artist portraits must not hold the artist page hostage.
  await Promise.race([job, new Promise((r) => setTimeout(r, isLowDataActive() ? 1200 : 2000))]);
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
