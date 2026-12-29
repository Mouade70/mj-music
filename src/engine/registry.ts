// Verified Artist Registry — authoritative artist source for ALL singers.
//
// Why: keyword filtering (originals.ts) only drops uploads that *admit*
// they are AI/cover/tribute. AI songs with clean titles by unknown
// "artists" sailed through and dominated shelves. So a track may only
// surface on home/charts/recommendations/search-default when its primary
// artist exists in an authoritative catalogue:
//
//   - iTunes/Apple artist catalogue (entity=musicArtist, CORS: *,
//     verified live 2026-12-29: Taylor Swift -> artistId 159260351)
//   - Deezer artist catalogue (search/artist, no CORS -> JSONP in the
//     browser; carries nb_fan + nb_album popularity evidence)
//   - MusicBrainz (open encyclopedia, artist MBIDs; rate-limited and
//     occasionally 503, so it is only a tie-breaker, never required)
//
// Researched and rejected: Genius (needs a user token), TheAudioDB
// (free key endpoint 404s), Wikidata (not a music catalogue — a famous
// person is not proof of a recording artist identity here).
//
// Rule (judgeArtistEvidence, pure + tested): exact normalised-name match
// in >=2 catalogues, OR Deezer exact with real audience (nb_fan>=5000 or
// nb_album>=3), OR iTunes exact + MusicBrainz exact. A single weak exact
// hit is NOT enough — AI uploads get distributed to one catalogue too.
// Tracks already verified against iTunes/Deezer reference recordings or
// matched from official charts pass without a lookup (their artist is by
// construction in the catalogue). If every catalogue is unreachable the
// list is returned unchanged (offline degradation, no badge) rather than
// emptying the app; if catalogues answered and the artist is unknown,
// the track is dropped.
import type { Track } from '../types';
import { cleanArtist, coreTitle, norm, primaryArtist, stringSimilarity } from './text';
import { nonOriginalReason } from './originals';

export interface ArtistEvidence {
  itunesId?: number;
  deezerId?: number;
  deezerFans?: number;
  deezerAlbums?: number;
  musicbrainzId?: string;
  image?: string;
  /** How many catalogues actually answered (0 = all unreachable). */
  answered: number;
  /** How many catalogues were tried but unreachable. A negative
   *  verdict is only conclusive when nothing was unreachable. */
  unreachable?: number;
}
export type RegistryStatus = 'verified' | 'unknown' | 'unreachable' | 'inconclusive';

/**
 * Per-artist verdict. `unknown` = catalogues answered and the artist
 * is not verifiably there (drop). `unreachable` = nothing answered
 * (keep, no badge). `inconclusive` = some answered negatively but
 * another catalogue that could verify alone was unreachable (keep,
 * no badge) — one artist's outage must not drop another's tracks,
 * and a partial outage must not read as absence.
 */
export function registryStatus(ev: ArtistEvidence): RegistryStatus {
  if (judgeArtistEvidence(ev)) return 'verified';
  if (!ev.answered) return 'unreachable';
  if ((ev.unreachable ?? 0) > 0) return 'inconclusive';
  return 'unknown';
}
export interface ArtistRecord extends ArtistEvidence {
  name: string;
  key: string;
  verified: boolean;
  status?: RegistryStatus;
  sources: string[];
  /** Core titles from the artist's official discography (Deezer top +
   *  iTunes lookup). A shelf track must be a real recording of theirs,
   *  not an AI upload borrowing the name. */
  discography?: string[];
}

/** Pure verdict: is this evidence enough to call the artist verified? */
export function judgeArtistEvidence(ev: ArtistEvidence): boolean {
  const catalogues = [ev.itunesId, ev.deezerId, ev.musicbrainzId].filter(Boolean).length;
  if (catalogues >= 2) return true;
  if (ev.deezerId && ((ev.deezerFans || 0) >= 5000 || (ev.deezerAlbums || 0) >= 3)) return true;
  return false;
}

export const artistKey = (name: string) => primaryArtist(name || '');

/* eslint-disable @typescript-eslint/no-explicit-any */
async function fetchJson(url: string, ms = 7000): Promise<any> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function deezerJsonp(url: string, ms = 7000): Promise<any> {
  return new Promise((resolve, reject) => {
    const cb = `__mjDeezerArtist${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const script = document.createElement('script');
    const timer = setTimeout(() => { cleanup(); reject(new Error('timeout')); }, ms);
    const cleanup = () => { clearTimeout(timer); delete (window as any)[cb]; script.remove(); };
    (window as any)[cb] = (data: any) => { cleanup(); resolve(data); };
    script.onerror = () => { cleanup(); reject(new Error('unreachable')); };
    script.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
    document.head.appendChild(script);
  });
}

const exact = (candidate: string, key: string) => primaryArtist(candidate) === key && !!key;

async function lookupItunes(name: string, key: string): Promise<number | undefined> {
  const url = 'https://itunes.apple.com/search?' + new URLSearchParams({
    term: name, media: 'music', entity: 'musicArtist', limit: '5',
  });
  const json = await fetchJson(url);
  const hit = (json.results || []).find((r: any) => r.artistName && exact(r.artistName, key));
  return hit?.artistId ? Number(hit.artistId) : undefined;
}

async function lookupDeezer(name: string, key: string) {
  const url = `https://api.deezer.com/search/artist?q=${encodeURIComponent(name)}&limit=5`;
  const json = typeof document !== 'undefined' ? await deezerJsonp(url) : await fetchJson(url);
  if (json?.error) throw new Error('deezer error');
  const hit = (json.data || []).find((r: any) => r.name && exact(r.name, key));
  return hit ? { id: Number(hit.id), fans: hit.nb_fan || 0, albums: hit.nb_album || 0, image: hit.picture_xl || hit.picture_big || '' } : undefined;
}

async function lookupMusicBrainz(name: string, key: string): Promise<string | undefined> {
  const url = 'https://musicbrainz.org/ws/2/artist/?' + new URLSearchParams({
    query: `artist:"${name.replace(/"/g, '')}"`, fmt: 'json', limit: '5',
  });
  const json = await fetchJson(url, 6000);
  const hit = (json.artists || []).find(
    (a: any) => a.name && exact(a.name, key) && (a.score ?? 100) >= 90,
  );
  return hit?.id || undefined;
}


async function fetchDiscography(ev: ArtistEvidence): Promise<string[]> {
  const titles = new Set<string>();
  const jobs: Promise<void>[] = [];
  if (ev.deezerId) jobs.push((async () => {
    const url = `https://api.deezer.com/artist/${ev.deezerId}/top?limit=50`;
    const json = typeof document !== 'undefined' ? await deezerJsonp(url) : await fetchJson(url);
    for (const t of json.data || []) if (t.title) titles.add(coreTitle(t.title));
  })().catch(() => {}));
  if (ev.itunesId) jobs.push((async () => {
    const json = await fetchJson(`https://itunes.apple.com/lookup?id=${ev.itunesId}&entity=song&limit=100`);
    for (const r of json.results || []) if (r.trackName) titles.add(coreTitle(r.trackName));
  })().catch(() => {}));
  await Promise.all(jobs);
  return [...titles].filter(Boolean);
}

/** Is this title one of the artist's real recordings? */
export function inDiscography(title: string, discography?: string[]): boolean {
  if (!discography?.length) return true; // discography unavailable: no evidence either way
  const core = coreTitle(title);
  if (!core) return false;
  return discography.some((d) => d === core || stringSimilarity(d, core) >= 0.85 ||
    (core.length > 4 && d.includes(core)) || (d.length > 4 && core.includes(d)));
}

/* ---------------- cache: memory + localStorage ---------------- */
const LS_KEY = 'mj-artist-registry-v1';
const POS_TTL = 14 * 24 * 3600_000;
const NEG_TTL = 2 * 24 * 3600_000;
const mem = new Map<string, { rec: ArtistRecord; at: number }>();
let lsLoaded = false;

function loadLs() {
  if (lsLoaded || typeof localStorage === 'undefined') return;
  lsLoaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    for (const [k, v] of Object.entries<any>(raw)) if (v?.rec) mem.set(k, v);
  } catch { /* corrupt cache is just a cache miss */ }
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function saveLs() {
  if (typeof localStorage === 'undefined' || saveTimer) return;
  // Debounced: verifyArtists can save dozens of times in one search,
  // each stringifying the whole registry on the main thread.
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      const entries = [...mem.entries()].slice(-400);
      localStorage.setItem(LS_KEY, JSON.stringify(Object.fromEntries(entries)));
    } catch { /* quota: registry still works from memory */ }
  }, 800);
}
function cached(key: string): ArtistRecord | null {
  loadLs();
  const hit = mem.get(key);
  if (!hit) return null;
  const status = hit.rec.status ?? registryStatus(hit.rec);
  if (status === 'unreachable' || status === 'inconclusive') return null;
  const ttl = hit.rec.verified ? POS_TTL : NEG_TTL;
  return Date.now() - hit.at < ttl ? { ...hit.rec, status } : null;
}

/** Look one artist up in the authoritative catalogues (cached). */
export async function lookupArtist(rawName: string): Promise<ArtistRecord> {
  const name = cleanArtist(rawName || '');
  const key = artistKey(rawName || '');
  if (!name || !key) return { name, key, verified: false, sources: [], answered: 0 };
  const hit = cached(key);
  if (hit) return hit;

  const ev: ArtistEvidence = { answered: 0, unreachable: 0 };
  const [itunes, deezer] = await Promise.allSettled([lookupItunes(name, key), lookupDeezer(name, key)]);
  if (itunes.status === 'fulfilled') { ev.answered++; if (itunes.value) ev.itunesId = itunes.value; }
  else ev.unreachable = (ev.unreachable ?? 0) + 1;
  if (deezer.status === 'fulfilled') {
    ev.answered++;
    if (deezer.value) { ev.deezerId = deezer.value.id; ev.deezerFans = deezer.value.fans; ev.deezerAlbums = deezer.value.albums; if (deezer.value.image) ev.image = deezer.value.image; }
  } else ev.unreachable = (ev.unreachable ?? 0) + 1;
  // MusicBrainz only as tie-breaker for a single weak catalogue hit —
  // it is rate-limited (1 req/s) and must not slow the common path.
  const catalogues = [ev.itunesId, ev.deezerId].filter(Boolean).length;
  if (!judgeArtistEvidence(ev) && catalogues === 1) {
    try {
      const mb = await lookupMusicBrainz(name, key);
      ev.answered++;
      if (mb) ev.musicbrainzId = mb;
    } catch { ev.unreachable = (ev.unreachable ?? 0) + 1; }
  }
  const sources = [
    ev.itunesId ? 'itunes' : '', ev.deezerId ? 'deezer' : '', ev.musicbrainzId ? 'musicbrainz' : '',
  ].filter(Boolean);
  const verified = judgeArtistEvidence(ev);
  const discography = verified ? await fetchDiscography(ev) : undefined;
  const status = registryStatus(ev);
  const rec: ArtistRecord = { name, key, verified, status, sources, discography, ...ev };
  // Cache only conclusive verdicts: an inconclusive/unreachable
  // negative cached for days would keep dropping a real artist
  // long after the catalogue recovered.
  if (status === 'verified' || status === 'unknown') { mem.delete(key); mem.set(key, { rec, at: Date.now() }); while (mem.size > 600) mem.delete(mem.keys().next().value as string); saveLs(); }
  return rec;
}

/** Batch lookup with bounded concurrency. */
export async function verifyArtists(names: string[]): Promise<Map<string, ArtistRecord>> {
  const unique = [...new Map(names.map((n) => [artistKey(n), n])).entries()]
    .filter(([k]) => k).slice(0, 40);
  const out = new Map<string, ArtistRecord>();
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const [key, name] = unique[next++];
      out.set(key, await lookupArtist(name));
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, unique.length) }, worker));
  return out;
}

export interface RegistryFilterOptions {
  /** Search query: explicit "ai/cover/…" asks bypass the registry. */
  query?: string;
  /** Keep tracks whose artist the user explicitly typed (exact query). */
  explicitArtistQuery?: boolean;
}

/**
 * Keep only tracks by registry-verified artists (or already
 * reference/chart-verified recordings). Unknown-artist tracks — the AI
 * flood — are dropped. Kept tracks gain artistVerified + sources so the
 * blue badge means exactly this registry verdict.
 */
export async function filterToRegistry<T extends Track>(
  tracks: T[], opts: RegistryFilterOptions = {},
): Promise<T[]> {
  const q = opts.query || '';
  if (q && /\b(ai|cover|tribute|karaoke|nightcore|sped|slowed|instrumental|remix|ذكاء|كوفر)\b/i.test(q))
    return tracks;
  const clean = tracks.filter((t) => !nonOriginalReason(t, q));
  const need = clean.filter((t) => !(t.verified || t.official || t.artistVerified));
  const records = need.length ? await verifyArtists(need.map((t) => t.artist)) : new Map();
  const qKey = artistKey(q);
  return clean.flatMap((t) => {
    if (t.verified || t.official || t.artistVerified)
      return [{ ...t, artistVerified: true }];
    const rec = records.get(artistKey(t.artist));
    if (rec?.verified && inDiscography(t.title, rec.discography))
      return [{ ...t, artistVerified: true, artistSources: rec.sources, artistFans: rec.deezerFans }];
    // Per-artist decision: THIS artist's catalogues unreachable or
    // inconclusive -> degrade (keep, no badge). Another artist
    // answering must not turn this one's outage into a drop.
    const status = rec ? (rec.status ?? registryStatus(rec)) : 'unreachable';
    if (status === 'unreachable' || status === 'inconclusive') return [t];
    if (opts.explicitArtistQuery && qKey && artistKey(t.artist) === qKey) return [t];
    return [];
  });
}

/** Synchronous badge verdict: registry-verified artist only. */
export const isRegistryVerified = (t: {
  artistVerified?: boolean; verified?: boolean; official?: boolean; artistFans?: number;
}) => !!((t.verified || t.official) ||
  (t.artistVerified && (t.artistFans === undefined || t.artistFans >= 1000)));

export { norm };

export interface OfficialAlbum { title: string; date: string; cover: string; type: string; source: string; trackCount?: number; collectionId?: number }
/** One recording from the official most-listened list (Deezer /top rank
 *  order, iTunes song-lookup popularity order as fallback). */
export interface OfficialTopTrack { title: string; album?: string; cover?: string; date?: string }
/** Order playable tracks by the official most-listened list; tracks not
 *  on it keep their relative order after the ranked ones. Pure + tested. */
export function orderByOfficialTop<T extends { title: string }>(tracks: T[], top: OfficialTopTrack[]): T[] {
  const rank = new Map(top.map((t, i) => [coreTitle(t.title), i]));
  return tracks.map((t, i) => ({ t, i, r: rank.get(coreTitle(t.title)) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.t);
}
/** Official artist profile: image, real fan count, discography newest-first.
 *  Deezer (picture_xl, nb_fan, albums+release_date) + iTunes lookup albums. */
export async function fetchOfficialArtist(name: string): Promise<{
  record: ArtistRecord; image: string; fans?: number; albums: OfficialAlbum[]; topTracks: OfficialTopTrack[];
}> {
  const record = await lookupArtist(name);
  const albums: OfficialAlbum[] = [];
  const deezerTop: OfficialTopTrack[] = [];
  const itunesTop: OfficialTopTrack[] = [];
  const jobs: Promise<void>[] = [];
  if (record.deezerId) jobs.push((async () => {
    const url = `https://api.deezer.com/artist/${record.deezerId}/albums?limit=50`;
    const json = typeof document !== 'undefined' ? await deezerJsonp(url) : await fetchJson(url);
    for (const a of json.data || []) if (a.title) albums.push({
      title: a.title, date: a.release_date || '', cover: a.cover_xl || a.cover_big || '',
      type: a.record_type || 'album', source: 'deezer', trackCount: a.nb_tracks || undefined,
    });
  })().catch(() => {}));
  if (record.deezerId) jobs.push((async () => {
    // Deezer /top is the real most-listened order (rank), not release order.
    const url = `https://api.deezer.com/artist/${record.deezerId}/top?limit=50`;
    const json = typeof document !== 'undefined' ? await deezerJsonp(url) : await fetchJson(url);
    for (const t of json.data || []) if (t.title) deezerTop.push({
      title: t.title, album: t.album?.title, cover: t.album?.cover_xl || t.album?.cover_big || '',
    });
  })().catch(() => {}));
  if (record.itunesId) jobs.push((async () => {
    const json = await fetchJson(`https://itunes.apple.com/lookup?id=${record.itunesId}&entity=album&limit=100`);
    for (const r of json.results || []) if (r.collectionName) albums.push({
      title: r.collectionName, date: (r.releaseDate || '').slice(0, 10),
      cover: (r.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/1000x1000bb.'),
      type: /\s-\sEP$/i.test(r.collectionName) ? 'ep' : (r.trackCount || 0) <= 3 ? 'single' : 'album', source: 'itunes',
      trackCount: r.trackCount || undefined, collectionId: r.collectionId || undefined,
    });
  })().catch(() => {}));
  if (record.itunesId) jobs.push((async () => {
    // iTunes song lookup returns the artist's songs in popularity order
    // (Adele: Skyfall, Easy On Me, Rolling in the Deep, Hello, …) — the
    // most-listened fallback when Deezer is unreachable.
    const json = await fetchJson(`https://itunes.apple.com/lookup?id=${record.itunesId}&entity=song&limit=100`);
    for (const r of json.results || []) if (r.trackName) itunesTop.push({
      title: r.trackName, album: r.collectionName,
      cover: (r.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/1000x1000bb.'),
      date: (r.releaseDate || '').slice(0, 10),
    });
  })().catch(() => {}));
  await Promise.all(jobs);
  const seen = new Set<string>();
  const deduped = albums
    .sort((a, b) => b.date.localeCompare(a.date))
    .filter((a) => { const k = coreTitle(a.title); if (seen.has(k)) return false; seen.add(k); return true; });
  const topSeen = new Set<string>();
  const topTracks = (deezerTop.length >= 5 ? deezerTop : itunesTop)
    .filter((t) => { const k = coreTitle(t.title); if (!k || topSeen.has(k)) return false; topSeen.add(k); return true; });
  return { record, image: record.image || '', fans: record.deezerFans, albums: deduped, topTracks };
}
/** Newest real album (not a minor single/EP) from official discography. */
export const latestOfficialAlbum = (albums: OfficialAlbum[]) =>
  albums.find((a) => a.type === 'album') || albums[0];

/** Official tracklist of one album (iTunes collection lookup), in album
 *  order. Display only — playable streams are resolved separately and
 *  never faked for tracks the catalogue does not carry. */
export async function fetchOfficialAlbumTracklist(collectionId: number): Promise<{ title: string; duration: number }[]> {
  const json = await fetchJson(`https://itunes.apple.com/lookup?id=${collectionId}&entity=song&limit=200`);
  return (json.results || [])
    .filter((r: any) => r.trackName)
    .sort((a: any, b: any) => (a.discNumber || 1) - (b.discNumber || 1) || (a.trackNumber || 0) - (b.trackNumber || 0))
    .map((r: any) => ({ title: r.trackName as string, duration: Math.round((r.trackTimeMillis || 0) / 1000) }));
}
