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
import { hasArtistProof, hasRecordingProof, nonOriginalReason } from './originals';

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
/** Hard registry limits: one batch never fans out unbounded catalogue
 *  requests, and cached discographies stay small enough for localStorage. */
export const REGISTRY_MAX_ARTISTS_PER_BATCH = 40;
export const REGISTRY_MAX_CONCURRENT = 4;
export const REGISTRY_MAX_DISCOGRAPHY = 120;
export const REGISTRY_MAX_CACHED = 400;
export const REGISTRY_MAX_PERSISTED = 200;
export const REGISTRY_MAX_NAME_CHARS = 120;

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
async function fetchJson(url: string, ms = 5000): Promise<any> {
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

function deezerJsonp(url: string, ms = 5000): Promise<any> {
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
  const json = await fetchJson(url, 4500);
  const hit = (json.artists || []).find(
    (a: any) => a.name && exact(a.name, key) && (a.score ?? 100) >= 90,
  );
  return hit?.id || undefined;
}


export interface OfficialTopTrack { title: string; album?: string; cover?: string; date?: string }
/** Rows behind the discography title list, kept so fetchOfficialArtist
 *  does not refetch Deezer /top + iTunes songs it just downloaded. */
const topRowsCache = new Map<string, OfficialTopTrack[]>();
async function fetchDiscography(ev: ArtistEvidence): Promise<string[]> {
  const titles = new Set<string>();
  const jobs: Promise<void>[] = [];
  if (ev.deezerId) jobs.push((async () => {
    const url = `https://api.deezer.com/artist/${ev.deezerId}/top?limit=50`;
    const json = typeof document !== 'undefined' ? await deezerJsonp(url) : await fetchJson(url);
    const rows: OfficialTopTrack[] = [];
    for (const t of json.data || []) if (t.title) {
      titles.add(coreTitle(t.title));
      rows.push({ title: t.title, album: t.album?.title, cover: t.album?.cover_xl || t.album?.cover_big || '' });
    }
    if (rows.length) topRowsCache.set(`d:${ev.deezerId}`, rows);
  })().catch(() => {}));
  if (ev.itunesId) jobs.push((async () => {
    const json = await fetchJson(`https://itunes.apple.com/lookup?id=${ev.itunesId}&entity=song&limit=100`);
    const rows: OfficialTopTrack[] = [];
    for (const r of json.results || []) if (r.trackName) {
      titles.add(coreTitle(r.trackName));
      rows.push({
        title: r.trackName, album: r.collectionName,
        cover: (r.artworkUrl100 || '').replace(/\/\d+x\d+bb\./, '/1000x1000bb.'),
        date: (r.releaseDate || '').slice(0, 10),
      });
    }
    if (rows.length) topRowsCache.set(`i:${ev.itunesId}`, rows);
  })().catch(() => {}));
  await Promise.all(jobs);
  return [...titles].filter(Boolean).slice(0, REGISTRY_MAX_DISCOGRAPHY);
}

/** Is this title one of the artist's real recordings? */
export function inDiscography(title: string, discography?: string[]): boolean {
  if (!discography?.length) return false; // no discography = no proof this title is theirs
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
let registryGeneration = 0;
let lsLoaded = false;

function loadLs() {
  if (lsLoaded || typeof localStorage === 'undefined') return;
  lsLoaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    const now = Date.now();
    for (const [k, v] of Object.entries<any>(raw)) {
      if (!v?.rec || typeof v.at !== 'number' || typeof k !== 'string' || k.length > 200) continue;
      const status = v.rec.status ?? registryStatus(v.rec);
      if (status === 'unreachable' || status === 'inconclusive') continue;
      if (now - v.at >= (v.rec.verified ? POS_TTL : NEG_TTL)) continue;
      if (Array.isArray(v.rec.discography)) v.rec.discography = v.rec.discography.slice(0, REGISTRY_MAX_DISCOGRAPHY);
      mem.set(k, v);
      if (mem.size >= REGISTRY_MAX_CACHED) break;
    }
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
      const entries = [...mem.entries()].slice(-REGISTRY_MAX_PERSISTED);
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

const lookupInflight = new Map<string, Promise<ArtistRecord>>();
let lookupActive = 0;
const lookupWaiters: (() => void)[] = [];
async function lookupSlot<T>(fn: () => Promise<T>): Promise<T> {
  if (lookupActive >= REGISTRY_MAX_CONCURRENT)
    await new Promise<void>((res) => lookupWaiters.push(res));
  lookupActive++;
  try { return await fn(); }
  finally { lookupActive--; lookupWaiters.shift()?.(); }
}

/** Look one artist up in the authoritative catalogues (cached).
 *  Concurrent lookups for the same artist share one request set, and
 *  total catalogue fan-out is semaphore-bounded across all callers. */
export function lookupArtist(rawName: string): Promise<ArtistRecord> {
  const name = cleanArtist((rawName || '').slice(0, REGISTRY_MAX_NAME_CHARS));
  const key = artistKey(name);
  if (!name || !key) return Promise.resolve({ name, key, verified: false, sources: [], answered: 0 });
  const hit = cached(key);
  if (hit) return Promise.resolve(hit);
  const pending = lookupInflight.get(key);
  if (pending) return pending;
  const job = lookupSlot(() => lookupArtistUncached(name, key))
    .finally(() => { if (lookupInflight.get(key) === job) lookupInflight.delete(key); });
  lookupInflight.set(key, job);
  return job;
}

async function lookupArtistUncached(name: string, key: string): Promise<ArtistRecord> {
  const gen = registryGeneration;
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
  if ((status === 'verified' || status === 'unknown') && gen === registryGeneration) { mem.delete(key); mem.set(key, { rec, at: Date.now() }); while (mem.size > REGISTRY_MAX_CACHED) mem.delete(mem.keys().next().value as string); saveLs(); }
  return rec;
}

/** Batch lookup with bounded concurrency. */
export async function verifyArtists(names: string[]): Promise<Map<string, ArtistRecord>> {
  const unique = [...new Map(names.map((n) => [artistKey(n), n])).entries()]
    .filter(([k]) => k).slice(0, REGISTRY_MAX_ARTISTS_PER_BATCH);
  const out = new Map<string, ArtistRecord>();
  let next = 0;
  const worker = async () => {
    while (next < unique.length) {
      const [key, name] = unique[next++];
      out.set(key, await lookupArtist(name));
    }
  };
  await Promise.all(Array.from({ length: Math.min(REGISTRY_MAX_CONCURRENT, unique.length) }, worker));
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
  // Only proof-carrying rows skip the registry; bare/heuristic flags
  // (official shelf, persisted verified) must re-prove themselves.
  const need = clean.filter((t) => !(hasRecordingProof(t) || hasArtistProof(t)));
  const records = need.length ? await verifyArtists(need.map((t) => t.artist)) : new Map();
  const qKey = artistKey(q);
  return clean.flatMap((t) => {
    if (hasRecordingProof(t) || hasArtistProof(t)) return [t];
    const rec = records.get(artistKey(t.artist));
    if (rec?.verified && inDiscography(t.title, rec.discography))
      return [{ ...t, artistVerified: true, artistSources: rec.sources, artistFans: rec.deezerFans }];
    // Verified artist but this title is not provably in their
    // discography (or discography unavailable): keep only when the
    // user explicitly asked for that artist, and never with a badge.
    if (rec?.verified) {
      return opts.explicitArtistQuery && qKey && artistKey(t.artist) === qKey
        ? [{ ...t, artistVerified: false, artistSources: undefined }] : [];
    }
    // Per-artist decision: THIS artist's catalogues unreachable or
    // inconclusive -> degrade (keep, no badge). Another artist
    // answering must not turn this one's outage into a drop.
    const status = rec ? (rec.status ?? registryStatus(rec)) : 'unreachable';
    if (status === 'unreachable' || status === 'inconclusive') return [t];
    if (opts.explicitArtistQuery && qKey && artistKey(t.artist) === qKey) return [t];
    return [];
  });
}

/** Synchronous badge verdict: proof-carrying rows only (see originals). */
export const isRegistryVerified = (t: {
  artistVerified?: boolean; artistSources?: string[];
  verified?: boolean; verifiedBy?: string[]; official?: boolean; artistFans?: number;
}) => hasRecordingProof(t) || hasArtistProof(t);

export { norm };

export interface OfficialAlbum { title: string; date: string; cover: string; type: string; source: string; trackCount?: number; collectionId?: number; deezerId?: number }
/** Merge Deezer+iTunes rows for the same release instead of dropping
 *  one: Adele "21" kept only the Deezer row, losing the iTunes
 *  collectionId, so its official tracklist could never load and the
 *  album page showed no songs at all. Pure + tested. */
export function mergeOfficialAlbums(albums: OfficialAlbum[]): OfficialAlbum[] {
  const rank = (t: string) => (t === 'album' ? 0 : t === 'ep' ? 1 : 2);
  const byTitle = new Map<string, OfficialAlbum>();
  for (const a of [...albums].sort((x, y) => y.date.localeCompare(x.date))) {
    const k = coreTitle(a.title);
    if (!k) continue;
    const cur = byTitle.get(k);
    if (!cur) { byTitle.set(k, { ...a }); continue; }
    cur.collectionId = cur.collectionId || a.collectionId;
    cur.deezerId = cur.deezerId || a.deezerId;
    cur.trackCount = cur.trackCount || a.trackCount;
    cur.cover = cur.cover || a.cover;
    cur.date = cur.date || a.date;
    if (rank(a.type) < rank(cur.type)) cur.type = a.type;
  }
  return [...byTitle.values()].sort((x, y) => y.date.localeCompare(x.date));
}
/** Order playable tracks by the official most-listened list; tracks not
 *  on it keep their relative order after the ranked ones. Pure + tested. */
export function orderByOfficialTop<T extends { title: string }>(tracks: T[], top: OfficialTopTrack[]): T[] {
  const rank = new Map(top.map((t, i) => [coreTitle(t.title), i]));
  return tracks.map((t, i) => ({ t, i, r: rank.get(coreTitle(t.title)) ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.t);
}
/** Official artist profile: image, real fan count, discography newest-first.
 *  Deezer (picture_xl, nb_fan, albums+release_date) + iTunes lookup albums. */
export interface OfficialArtist {
  record: ArtistRecord; image: string; fans?: number; albums: OfficialAlbum[]; topTracks: OfficialTopTrack[];
}
/** Artist page + its album pages ask for the same official profile;
 *  without this cache every album open refetched the whole
 *  discography (~2.2s live for Adele/Jul). Empty results are not
 *  cached, so a transient outage stays retryable. */
const officialArtistCache = new Map<string, { at: number; job: Promise<OfficialArtist> }>();
export function fetchOfficialArtist(name: string): Promise<OfficialArtist> {
  const key = norm(name);
  const hit = officialArtistCache.get(key);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.job;
  const job = fetchOfficialArtistUncached(name).then((r) => {
    if (!r.albums.length && !r.topTracks.length) officialArtistCache.delete(key);
    return r;
  }, (e) => { officialArtistCache.delete(key); throw e; });
  officialArtistCache.set(key, { at: Date.now(), job });
  return job;
}
async function fetchOfficialArtistUncached(name: string): Promise<OfficialArtist> {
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
      deezerId: a.id ? Number(a.id) : undefined,
    });
  })().catch(() => {}));
  const cachedDeezerTop = record.deezerId ? topRowsCache.get(`d:${record.deezerId}`) : undefined;
  if (cachedDeezerTop?.length) deezerTop.push(...cachedDeezerTop);
  else if (record.deezerId) jobs.push((async () => {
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
  const cachedItunesTop = record.itunesId ? topRowsCache.get(`i:${record.itunesId}`) : undefined;
  if (cachedItunesTop?.length) itunesTop.push(...cachedItunesTop);
  else if (record.itunesId) jobs.push((async () => {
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
  const deduped = mergeOfficialAlbums(albums);
  const topSeen = new Set<string>();
  const topTracks = (deezerTop.length >= 5 ? deezerTop : itunesTop)
    .filter((t) => { const k = coreTitle(t.title); if (!k || topSeen.has(k)) return false; topSeen.add(k); return true; });
  return { record, image: record.image || '', fans: record.deezerFans, albums: deduped, topTracks };
}
/** Newest real album (not a minor single/EP) from official discography. */
export const latestOfficialAlbum = (albums: OfficialAlbum[]) =>
  albums.find((a) => a.type === 'album') || albums[0];

/** Official tracklist of one album, in album order. Display only —
 *  playable streams are resolved separately and never faked for
 *  tracks the catalogue does not carry. Tries, in order: iTunes
 *  collection lookup, Deezer album tracks, then an exact
 *  title+artist catalogue search on both (an album row that lost
 *  its ids in a merge must still open with its real tracklist). */
export async function fetchOfficialAlbumTracklist(
  album: OfficialAlbum | number, artistName = '',
): Promise<{ title: string; duration: number }[]> {
  const off: OfficialAlbum = typeof album === 'number'
    ? { title: '', date: '', cover: '', type: 'album', source: 'itunes', collectionId: album }
    : album;
  const byItunes = async (collectionId: number) => {
    const json = await fetchJson(`https://itunes.apple.com/lookup?id=${collectionId}&entity=song&limit=200`);
    return (json.results || [])
      .filter((r: any) => r.trackName && (!artistName || primaryArtist(r.artistName || '') === primaryArtist(artistName)))
      .sort((a: any, b: any) => (a.discNumber || 1) - (b.discNumber || 1) || (a.trackNumber || 0) - (b.trackNumber || 0))
      .map((r: any) => ({ title: r.trackName as string, duration: Math.round((r.trackTimeMillis || 0) / 1000) }));
  };
  const byDeezer = async (deezerId: number) => {
    const url = `https://api.deezer.com/album/${deezerId}/tracks?limit=100`;
    const json = typeof document !== 'undefined' ? await deezerJsonp(url) : await fetchJson(url);
    if (json?.error) throw new Error('deezer error');
    return (json.data || [])
      .filter((r: any) => r.title && (!artistName || primaryArtist(r.artist?.name || artistName) === primaryArtist(artistName)))
      .map((r: any) => ({ title: r.title as string, duration: Number(r.duration) || 0 }));
  };
  const attempts: (() => Promise<{ title: string; duration: number }[]>)[] = [];
  if (off.collectionId) attempts.push(() => byItunes(off.collectionId!));
  if (off.deezerId) attempts.push(() => byDeezer(off.deezerId!));
  if (off.title && artistName) {
    attempts.push(async () => {
      const url = 'https://itunes.apple.com/search?' + new URLSearchParams({
        term: `${off.title} ${artistName}`, media: 'music', entity: 'album', limit: '10',
      });
      const json = await fetchJson(url);
      const hit = (json.results || []).find((r: any) =>
        coreTitle(r.collectionName || '') === coreTitle(off.title)
        && primaryArtist(r.artistName || '') === primaryArtist(artistName));
      if (!hit?.collectionId) throw new Error('no itunes album');
      return byItunes(Number(hit.collectionId));
    });
    attempts.push(async () => {
      const url = `https://api.deezer.com/search/album?q=${encodeURIComponent(`${artistName} ${off.title}`)}&limit=10`;
      const json = typeof document !== 'undefined' ? await deezerJsonp(url) : await fetchJson(url);
      const hit = (json.data || []).find((r: any) =>
        coreTitle(r.title || '') === coreTitle(off.title)
        && primaryArtist(r.artist?.name || '') === primaryArtist(artistName));
      if (!hit?.id) throw new Error('no deezer album');
      return byDeezer(Number(hit.id));
    });
  }
  for (const attempt of attempts) {
    try {
      const rows = await attempt();
      if (rows.length) return rows;
    } catch { /* next catalogue */ }
  }
  return [];
}

/** Clear registry cache; in-flight lookups cannot resurrect it. */
export function clearRegistryCache(): void {
  registryGeneration++;
  mem.clear();
  topRowsCache.clear();
  officialArtistCache.clear();
  lookupInflight.clear();
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  try { localStorage.removeItem(LS_KEY); } catch { /* ignore */ }
}
