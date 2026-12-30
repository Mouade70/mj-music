// JioSaavn engine via public jiosaavn-api instances (see docs/ENGINE_HUNT_REA.md).
// Full-length streams are inline in search results (downloadUrl). No previews, ever.
import type { Track, Album, Artist, ArtistPage, AlbumPage, ExplicitState } from '../types';
import { decode } from '../types';
import { LruCache } from './cache';
import { canonicalTrackKey, cleanArtistName, coreTitle, fuzzyCoverage, norm, primaryArtist, stringSimilarity, tokens } from './text';
import { rankTracks } from './rank';
import { fetchOfficialArtist, fetchOfficialAlbumTracklist, latestOfficialAlbum, filterToRegistry, orderByOfficialTop, type OfficialAlbum, type OfficialArtist, type OfficialTopTrack } from './registry';
import { enrichArtwork, enrichAlbumArtwork, enrichArtistArtwork, stripYouTubeThumb } from './artwork';
// YTM catalogue fill is a secondary source (artist/album pages), not
// Home/search first paint: load its chunk on first use only.
type YtModule = typeof import('./ytmusic');
let ytMod: YtModule | null = null;
const loadYt = (): Promise<YtModule> =>
  ytMod ? Promise.resolve(ytMod) : import('./ytmusic').then((m) => (ytMod = m));
const fillYtCatalogTracks = (...a: Parameters<YtModule['fillYtCatalogTracks']>) =>
  loadYt().then((m) => m.fillYtCatalogTracks(...a));
const ytAlbumTracks = (...a: Parameters<YtModule['ytAlbumTracks']>) =>
  loadYt().then((m) => m.ytAlbumTracks(...a));
const ytArtistTopTracks = (...a: Parameters<YtModule['ytArtistTopTracks']>) =>
  loadYt().then((m) => m.ytArtistTopTracks(...a));
// Sync credit check: by the time ytTracks exist the module is loaded
// (they came from it); if it somehow is not, skip attaching ids.
const ytArtistCreditScore = (...a: Parameters<YtModule['ytArtistCreditScore']>): number =>
  ytMod ? ytMod.ytArtistCreditScore(...a) : 0;

// Self-host first: set VITE_SAAVN_INSTANCES (comma-separated) to your own
// jiosaavn-api deployment(s) — see docs/ENGINE_PROVIDERS.md (bom1 guide).
// Public instances stay as fallback so the app never dies with one host.
const configuredInstances = (() => {
  try {
    const raw = (import.meta as { env?: Record<string, string> }).env?.VITE_SAAVN_INSTANCES || '';
    return raw.split(',').map((s) => s.trim().replace(/\/$/, '')).filter((s) => /^https?:\/\//.test(s));
  } catch {
    return [];
  }
})();

export const INSTANCES = [
  ...configuredInstances,
  'https://saavn.vercel.app',
  'https://saavnx.vercel.app',
  'https://jiosaavnsearch-up.vercel.app',
].filter((v, i, a) => a.indexOf(v) === i);
let lastGood = 0;
// MM007: bounded (200 entries, 5 min TTL) instead of an ever-growing Map.
const cache = new LruCache<string, unknown>({ maxEntries: 300, ttlMs: 15 * 60_000 });

const inflightApi = new Map<string, Promise<unknown>>();
async function api<T>(path: string, fresh = false): Promise<T> {
  if (fresh) cache.delete(path);
  else if (cache.has(path)) return cache.get(path) as T;
  const pending = inflightApi.get(path) as Promise<T> | undefined;
  if (pending) return pending;
  const job = apiFetch<T>(path).finally(() => { if (inflightApi.get(path) === job) inflightApi.delete(path); });
  inflightApi.set(path, job as Promise<unknown>);
  return job;
}
/** Instances that just failed are skipped for a cooldown: with a dead
 *  first host every call used to pay its full timeout before falling
 *  through, so search/artist pages stacked 9s stalls per request. */
const instanceDownUntil = new Map<string, number>();
async function apiFetch<T>(path: string): Promise<T> {
  const ordered = INSTANCES.map((_, i) => INSTANCES[(lastGood + i) % INSTANCES.length]);
  const usable = ordered.filter((b) => (instanceDownUntil.get(b) || 0) <= Date.now());
  const pool = usable.length ? usable : ordered;
  // Delayed hedge: sticky last-good instance first, second joins
  // after 700ms, third on failure. Instant triple-race tripled
  // every call and contended itself into 4s aborts (audit 2026-12-30).
  const ctrls = pool.map(() => new AbortController());
  const attempt = async (base: string, i: number): Promise<T> => {
    const timer = setTimeout(() => ctrls[i].abort(), 4000);
    try {
      const res = await fetch(base + path, { signal: ctrls[i].signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json?.success || json.data == null) throw new Error('bad payload');
      lastGood = INSTANCES.indexOf(base);
      instanceDownUntil.delete(base);
      return json.data as T;
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError')
        instanceDownUntil.set(base, Date.now() + 45_000);
      throw e;
    } finally { clearTimeout(timer); }
  };
  try {
    const racers = pool.map((base, i) => i === 0
      ? attempt(base, i)
      : new Promise<T>((resolve, reject) => {
          const t = setTimeout(() => attempt(base, i).then(resolve, reject), 700 * i);
          ctrls[i].signal.addEventListener('abort', () => { clearTimeout(t); reject(new Error('hedge-aborted')); });
        }));
    const data = await Promise.any(racers);
    cache.set(path, data);
    return data;
  } catch {
    throw new Error('All music sources are unreachable');
  } finally {
    ctrls.forEach((c) => { try { c.abort(); } catch { /* done */ } });
  }
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const img = (arr: any[] | undefined, pref = 2) =>
  arr?.[pref]?.url || arr?.[arr.length - 1]?.url || arr?.[0]?.url || '';

/**
 * MM005: only a present boolean is evidence. A missing/null explicitContent
 * (some instances omit it) is `unknown`, never silently "clean".
 */
export function saavnExplicitState(value: unknown): ExplicitState {
  if (value === true || value === 'true') return 'explicit';
  if (value === false || value === 'false') return 'clean';
  return 'unknown';
}

export function mapSong(r: any): Track | null {
  if (!r?.id || !r?.name) return null;
  const streams: Record<string, string> = {};
  for (const d of r.downloadUrl || []) if (d?.quality && d?.url) streams[d.quality] = d.url;
  if (!Object.keys(streams).length) return null; // unplayable rows never surface
  const primary = r.artists?.primary || [];
  return {
    id: `saavn:${r.id}`, source: 'saavn', sourceId: String(r.id),
    title: decode(r.name),
    artist: primary.map((a: any) => cleanArtistName(decode(a.name))).filter(Boolean).join(', ') || 'Unknown artist',
    artistId: primary[0]?.id ? String(primary[0].id) : undefined,
    album: r.album?.name ? decode(r.album.name) : undefined,
    albumId: r.album?.id ? String(r.album.id) : undefined,
    cover: stripYouTubeThumb(img(r.image)), duration: Number(r.duration) || 0,
    year: r.year ? String(r.year) : undefined, language: r.language,
    explicit: saavnExplicitState(r.explicitContent), playCount: r.playCount || undefined, streams,
  };
}
export const mapAlbum = (r: any): Album => ({
  id: String(r.id), name: decode(r.name || r.title || ''),
  artist: (r.artists?.primary || []).map((a: any) => cleanArtistName(decode(a.name))).filter(Boolean).join(', '),
  artistId: r.artists?.primary?.[0]?.id ? String(r.artists.primary[0].id) : undefined,
  cover: stripYouTubeThumb(img(r.image)), year: r.year ? String(r.year) : undefined,
  songCount: r.songCount, language: r.language,
});
export const mapArtist = (r: any): Artist => ({
  id: String(r.id), name: cleanArtistName(decode(r.name || r.title || '')),
  // Saavn's grey default-artist PNG is not a photo: treat as missing so
  // official Deezer artwork (or the artist's own track cover) fills in.
  cover: /artist-default|default-music/i.test(img(r.image)) ? '' : stripYouTubeThumb(img(r.image)),
  role: r.role,
});

/**
 * Dedupe duplicate catalogue entries (same core title + primary artist +
 * duration within 3s), keeping the most-played copy. The old bucket key
 * (Math.round(duration/4)) let 233s/234s copies of one song both survive,
 * and its [^a-z0-9] normalisation collapsed every Arabic title to "".
 */
export function dedupe(tracks: Track[]): Track[] {
  const kept: Track[] = [];
  for (const t of tracks) {
    const key = canonicalTrackKey(t.title, t.artist);
    const dup = kept.findIndex(
      (k) =>
        canonicalTrackKey(k.title, k.artist) === key &&
        Math.abs(k.duration - t.duration) <= 3,
    );
    if (dup === -1) kept.push(t);
    else if ((t.playCount ?? 0) > (kept[dup].playCount ?? 0)) kept[dup] = t;
  }
  return kept;
}

const BAD = /\b(karaoke|cover version|tribute|nightcore|sped up|slowed|lofi|8d audio|ringtone|instrumental version)\b/i;
/**
 * Score a candidate against a wanted title/artist; penalise covers etc.
 * unless asked for. Fuzzy + Arabic-safe (the old exact-token, ASCII-only
 * version scored 0 for typos and for every Arabic title).
 * Scale kept compatible with existing callers: ~3/title word, ~4/artist
 * word for exact matches, covers -12, popularity bonus up to +7.
 */
export function matchScore(t: Track, title: string, artist: string): number {
  const titleWords = tokens(coreTitle(title));
  const artistWords = tokens(primaryArtist(artist));
  let score =
    fuzzyCoverage(titleWords, tokens(t.title)) * Math.max(3, titleWords.length * 3) +
    fuzzyCoverage(artistWords, tokens(t.artist)) * Math.max(4, artistWords.length * 4);
  // Whole-string agreement separates "Believer" from "Believer (Remix)".
  score += stringSimilarity(coreTitle(t.title), coreTitle(title)) * 2;
  if (BAD.test(`${t.title} ${t.album || ''} ${t.artist}`) && !BAD.test(title)) score -= 12;
  if (t.playCount) score += Math.min(7, Math.max(0, Math.log10(t.playCount) - 3));
  return score;
}

/** Every credited name in an artist string ("Kofs, Soso Maness, JUL"). */
export function creditNames(artist: string): string[] {
  return (artist || '')
    .split(/,|&|;|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bwith\b/i)
    .map((s) => cleanArtistName(s).replace(/^[.\s]+/, ''))
    .filter(Boolean);
}
/** True when `name` is one of the credited artists, not only the first.
 *  Collabs are how some artists exist in this catalogue at all: JUL's
 *  playable songs are "Bande organisée" (Kofs, …, JUL, SCH, …) and
 *  "ZOU BISOU" (Theodora, Jul) — primary-artist-only checks erased him. */
export function creditIncludes(artist: string, name: string): boolean {
  const key = norm(name);
  return !!key && creditNames(artist).some((c) => norm(c) === key);
}

/** Undeduped catalogue hits. Playback fallback needs the alternate
 *  copies dedupe() removes: when the kept copy's file is dead, another
 *  upload of the same recording is often the one that plays. */
export async function searchSongsRaw(query: string, limit = 30): Promise<Track[]> {
  const data = await api<any>(`/api/search/songs?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  return (data.results || []).map(mapSong).filter(Boolean) as Track[];
}
export async function searchSongs(query: string, limit = 30): Promise<Track[]> {
  const tracks = await searchSongsRaw(query, limit);
  // Official-first, typo-tolerant ranking (rank.ts). For the full
  // multi-source search with artist verification use search.ts searchAll().
  return rankTracks(dedupe(tracks), query);
}
export async function searchAlbums(query: string, limit = 20): Promise<Album[]> {
  const data = await api<any>(`/api/search/albums?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  const seen = new Set<string>();
  return (data.results || []).map(mapAlbum).filter((a: Album) => {
    const k = canonicalTrackKey(a.name, a.artist);
    if (seen.has(k) || !a.cover) return false; seen.add(k); return true;
  });
}
export async function searchArtists(query: string, limit = 20): Promise<Artist[]> {
  const data = await api<any>(`/api/search/artists?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  return (data.results || []).map(mapArtist).filter((a: Artist) => a.name && !/publishing|default/i.test(a.name));
}
/** Exact-name artist row, searching deep enough to find short names:
 *  Saavn's artist search is prefix-ranked, so "JUL" returns Julian
 *  Bunetta/Julia Michaels/… and the real Jul (id 843432) is 12th —
 *  a limit-10 search never sees him (verified live 2026-12-30). */
export async function resolveArtistByName(name: string): Promise<Artist | null> {
  const key = norm(name);
  if (!key) return null;
  const hits = await searchArtists(name, 30).catch(() => [] as Artist[]);
  return hits.find((a) => norm(a.name) === key && /^\d+$/.test(a.id)) || null;
}

/** Bounded-concurrency map: artist pages used to fan out one search per
 *  discography album in parallel (44 for JUL) and took ~39s to open. */
async function mapBounded<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i]); }
  }));
  return out;
}
/** Resolve one official album/single to a playable Saavn album when the
 *  catalogue carries it; otherwise keep the official entry with an
 *  `official:` id so the card still opens (official tracklist page)
 *  instead of being a dead button. Official artwork always wins.
 *  `allowSearch=false` skips the catalogue search (budget exhausted):
 *  the card still opens, it just resolves its tracks on that page. */
async function resolveOfficialAlbum(
  off: OfficialAlbum, artistName: string, pool: Album[], allowSearch = true,
): Promise<Album> {
  const year = off.date ? off.date.slice(0, 4) : undefined;
  const match = pool.find((a) => coreTitle(a.name) === coreTitle(off.title)
    && (!a.artist || creditIncludes(a.artist, artistName)));
  if (match) return { ...match, name: off.title, artist: artistName, cover: off.cover || match.cover, year: year || match.year, songCount: off.trackCount || match.songCount };
  if (allowSearch) {
    const found = await searchAlbums(`${off.title} ${artistName}`, 8).catch(() => [] as Album[]);
    const hit = found.find((a) => coreTitle(a.name) === coreTitle(off.title)
      && creditIncludes(a.artist, artistName));
    if (hit) return { ...hit, name: off.title, artist: artistName, cover: off.cover || hit.cover, year: year || hit.year, songCount: off.trackCount || hit.songCount };
  }
  return {
    id: `official:${encodeURIComponent(artistName)}:${encodeURIComponent(off.title)}`,
    name: off.title, artist: artistName, cover: off.cover, year, songCount: off.trackCount,
  };
}
/** Resolve a discography section with a search budget + bounded
 *  concurrency. JUL has 32 official albums + 12 singles; resolving
 *  every one with its own search made his page take ~39s (live). The
 *  newest entries get real catalogue ids first; the rest keep their
 *  official: id and still open. */
async function resolveOfficialAlbums(
  list: OfficialAlbum[], artistName: string, pool: Album[], searchBudget: number,
): Promise<Album[]> {
  let budget = searchBudget;
  const job = mapBounded(list, 4, (off) => {
    const inPool = pool.some((a) => coreTitle(a.name) === coreTitle(off.title));
    const allow = inPool || budget-- > 0;
    return resolveOfficialAlbum(off, artistName, pool, allow);
  });
  // Deadline: unresolved entries keep their official: id and still
  // open with the official tracklist — never block the artist page.
  const fallback = await Promise.all(list.map((off) => resolveOfficialAlbum(off, artistName, pool, false)));
  return withStageDeadline(job, 3500, fallback);
}

/** Race a stage against a deadline; a slow enrichment stage must
 *  never hold an artist/album page hostage (Jul took 11-39s). */
export function withStageDeadline<T>(job: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    job.catch(() => fallback),
    new Promise<T>((res) => setTimeout(() => res(fallback), ms)),
  ]);
}
const BAD_TOP = /\b(unofficial|remix|live|karaoke|tribute|cover)\b/i;
/** Find playable originals for an artist's official most-listened
 *  titles. Title-alone first: "Tchikita Jul" makes Saavn's prefix
 *  search return 115k "Julie/July" rows and bury the song, while the
 *  bare title + an exact credit check finds the real collabs
 *  ("Bande organisée", "ZOU BISOU"). Bounded + deadline-capped so a
 *  thin catalogue can never hold the artist page hostage. */
export async function discoverArtistSongs(
  artistName: string,
  topTracks: { title: string }[],
  maxTitles = 12,
): Promise<Track[]> {
  const seen = new Set<string>();
  const titles = topTracks.map((t) => t.title).filter((t) => {
    const k = coreTitle(t);
    if (!k || seen.has(k)) return false;
    seen.add(k); return true;
  }).slice(0, maxTitles);
  const found: Track[] = [];
  const accept = (hits: Track[], title: string) => hits.filter((t) =>
    coreTitle(t.title) === coreTitle(title)
    && creditIncludes(t.artist, artistName)
    && !BAD.test(t.title) && !BAD_TOP.test(t.title));
  const work = mapBounded(titles, 6, async (title) => {
    let hits = accept(await searchSongsRaw(title, 10).catch(() => [] as Track[]), title);
    // Short names poison the fallback query ("Tchikita Jul" -> Julie/
    // July prefix junk): it only costs a round-trip, never finds him.
    if (!hits.length && norm(artistName).length > 3)
      hits = accept(await searchSongsRaw(`${title} ${artistName}`, 10).catch(() => [] as Track[]), title);
    found.push(...hits);
  });
  await Promise.race([work, new Promise((r) => setTimeout(r, 6000))]);
  return dedupe(found);
}

/** Artwork enrichment only for rows actually missing a cover. Official
 *  discography entries already carry official artwork; enriching every
 *  album anyway fanned out ~150 iTunes/Deezer requests on JUL's page
 *  and was most of its ~20-39s open time. */
async function enrichMissingAlbums(albums: Album[]): Promise<Album[]> {
  const missing = albums.filter((a) => !a.cover);
  if (!missing.length) return albums;
  const enriched = await enrichAlbumArtwork(missing).catch(() => missing);
  const byId = new Map(enriched.map((a) => [a.id, a]));
  return albums.map((a) => byId.get(a.id) || a);
}
async function enrichMissingTracks(tracks: Track[]): Promise<Track[]> {
  const missing = tracks.filter((t) => !t.cover);
  if (!missing.length) return tracks;
  const enriched = await enrichArtwork(missing).catch(() => missing);
  const byId = new Map(enriched.map((t) => [t.id, t]));
  return tracks.map((t) => byId.get(t.id) || t);
}

/** Attach a YTM videoId to an existing playable copy (same core
 *  title, duration within 12s when both known): playback then has
 *  the Invidious/embed route if the Saavn stream dies. */
function attachYtIds(songs: Track[], ytTracks: Track[]): Track[] {
  if (!ytTracks.length) return songs;
  const byTitle = new Map(ytTracks.filter((t) => t.ytVideoId)
    .map((t) => [coreTitle(t.title), t]));
  return songs.map((t) => {
    if (t.ytVideoId) return t;
    const yt = byTitle.get(coreTitle(t.title));
    if (!yt || ytArtistCreditScore(yt.artist, t.artist, yt.title) !== 1
      || (t.duration && yt.duration && Math.abs(t.duration - yt.duration) > 8)) return t;
    return { ...t, ytVideoId: yt.ytVideoId, ytAlbumId: yt.ytAlbumId || t.ytAlbumId };
  });
}

/**
 * Top Songs fill from YouTube Music when the playable catalogue is
 * thin (Jul: 2 Saavn originals). Sources, in identity order: the
 * YTM artist browse top shelf (exact-name artist, songs credited to
 * them), then per-title YTM matches for the official most-listened
 * titles still missing. When the official top list is known, browse
 * extras outside it are NOT added (a same-name stranger's credited
 * songs must not land on this page); they only attach videoIds.
 * Existing copies keep their Saavn streams and gain the videoId.
 */
async function fillArtistTopSongs(
  ranked: Track[],
  artistName: string,
  topTracks: OfficialTopTrack[],
  browseJob?: Promise<Track[]>,
): Promise<Track[]> {
  // Full section + no browse already in flight: no extra requests
  // just to attach ids — play-time matching covers those copies.
  if (ranked.length >= 10 && !browseJob) return ranked;
  const browse = await withStageDeadline(
    browseJob ?? ytArtistTopTracks(artistName).catch(() => [] as Track[]),
    9000, [] as Track[]);
  const attached = attachYtIds(ranked, browse);
  if (attached.length >= 10) return attached;
  const officialByTitle = new Map(topTracks.map((t) => [coreTitle(t.title), t]));
  const have = new Set(attached.map((t) => coreTitle(t.title)));
  const browseExtras = browse.filter((t) => {
    const k = coreTitle(t.title);
    if (have.has(k)) return false;
    if (topTracks.length >= 5 && !officialByTitle.has(k)) return false;
    have.add(k);
    return true;
  }).map((t) => {
    const off = officialByTitle.get(coreTitle(t.title));
    return { ...t, title: off?.title || t.title, album: off?.album || t.album, cover: off?.cover || t.cover };
  });
  const missingOfficial = topTracks
    .filter((t) => !have.has(coreTitle(t.title)))
    .slice(0, Math.max(0, 15 - attached.length));
  const filled = missingOfficial.length
    ? await fillYtCatalogTracks(missingOfficial.map((t) => ({
        title: t.title, artist: artistName, album: t.album, cover: t.cover,
      })), 7000)
    : [];
  if (!browseExtras.length && !filled.length) return attached;
  return orderByOfficialTop(
    dedupe([...attached, ...filled, ...browseExtras]), topTracks).slice(0, 15);
}

/**
 * Merge YTM album tracks into an official album page: existing
 * Saavn copies gain the videoId, missing tracklist rows become
 * playable YTM tracks (official title/duration/cover preserved).
 * When the official tracklist is known, YTM deluxe/bonus extras
 * outside it stay out; a duration mismatch (>12s) is a different
 * recording and is never merged.
 */
function mergeYtAlbumSongs(
  songs: Track[],
  ytTracks: Track[],
  tracklist: { title: string; duration: number }[],
  albumTitle: string,
  official: OfficialArtist | null,
): Track[] {
  if (!ytTracks.length) return songs;
  const wanted = new Map(tracklist.map((t) => [coreTitle(t.title), t]));
  const out = attachYtIds(songs, ytTracks);
  const have = new Set(out.map((t) => coreTitle(t.title)));
  for (const yt of ytTracks) {
    if (!yt.ytVideoId) continue;
    const key = coreTitle(yt.title);
    if (!key || have.has(key)) continue;
    const want = wanted.get(key);
    if (tracklist.length && !want) continue;
    if (want?.duration && yt.duration && Math.abs(yt.duration - want.duration) > 8) continue;
    have.add(key);
    out.push({
      ...yt,
      title: want?.title || yt.title,
      album: albumTitle,
      duration: want?.duration || yt.duration,
      ...(official?.record.verified
        ? { artistVerified: true, artistFans: official.fans, artistSources: official.record.sources }
        : {}),
    });
  }
  return out;
}

export async function getArtist(id: string): Promise<ArtistPage> {
  // YouTube Music artist (search shelf): browse enrichment first —
  // this is what fills Jul/Adele-type gaps when YTM is reachable —
  // and the official-discography page as fallback when it is not
  // (bot-blocked), never a blank page.
  if (id.startsWith('ytartist:')) {
    const [, browseId = '', nameEnc = ''] = id.split(':');
    let name = nameEnc;
    try { name = decodeURIComponent(nameEnc); } catch { /* keep raw */ }
    const { ytArtist } = await import('./ytmusic');
    const page = await ytArtist(browseId, name).catch(() => null);
    if (page && (page.topSongs.length >= 10 || !name)) return page;
    if (page && name) {
      // YTM artist browse top shelf is only ~5 songs (Jul/Adele):
      // top it up from the official most-listened list, YTM-matched
      // to videoIds, instead of shipping a thin Top Songs section.
      const officialPage = await getOfficialArtistPage(name).catch(() => null);
      if (!officialPage || officialPage.topSongs.length <= page.topSongs.length) return page;
      const seen = new Set<string>();
      const topSongs = [...officialPage.topSongs, ...page.topSongs].filter((t) => {
        const k = coreTitle(t.title);
        if (seen.has(k)) return false;
        seen.add(k); return true;
      }).slice(0, 15);
      return {
        ...page,
        artist: {
          ...page.artist,
          cover: page.artist.cover || officialPage.artist.cover,
          followers: page.artist.followers || officialPage.artist.followers,
          verified: page.artist.verified || officialPage.artist.verified,
        },
        topSongs,
      };
    }
    if (name) return getOfficialArtistPage(name);
    throw new Error('artist-not-found');
  }
  // Reference-only artists (search intent with no Saavn row found, or a
  // cached `ref:` id from an older build) must still open: resolve the
  // real catalogue row by exact name, else build the page from the
  // official discography. The old code sent `ref:jul` to the Saavn API,
  // which answers success with an EMPTY artist — a blank page.
  if (id.startsWith('ref:')) {
    let name = id.slice(4);
    try { name = decodeURIComponent(name); } catch { /* old unencoded id */ }
    const resolved = await resolveArtistByName(name);
    if (resolved) return getArtist(resolved.id);
    return getOfficialArtistPage(name);
  }
  const d = await api<any>(`/api/artists/${encodeURIComponent(id)}`);
  const base = mapArtist(d);
  if (!base.name) {
    // Unknown id: the instances answer success + empty artist instead
    // of 404. Never render that as a blank page.
    if (!/^\d+$/.test(id)) return getOfficialArtistPage(id);
    throw new Error('artist-not-found');
  }
  const saavnAlbums = (d.topAlbums || []).map(mapAlbum) as Album[];
  const saavnSingles = (d.singles || []).map(mapAlbum) as Album[];
  // Official source data (Deezer/iTunes registry): real artist image, real
  // fan count, most-listened order and the FULL discography. Saavn alone
  // buried/missed most of it — Adele showed only album "30", an unofficial
  // remix in Top Songs, and unrelated 2025/26 "singles"; her real top
  // songs (Hello, Someone Like You, …) and albums 19/21/25 never appeared.
  // The artist-name song search runs alongside, not after, discography.
  const [official, searched] = await Promise.all([
    withStageDeadline(fetchOfficialArtist(base.name), 9000, null),
    withStageDeadline(searchSongs(base.name, 40), 5000, [] as Track[]),
  ]);
  const pool = [...saavnAlbums, ...saavnSingles];
  const latestOff = official ? latestOfficialAlbum(official.albums) : undefined;

  // Top Songs = most-listened first. Pool = Saavn topSongs + an artist
  // search (topSongs alone is ~10 rows, mostly the newest album), kept to
  // credited-artist originals only (collabs count: JUL exists here
  // mainly as a featured credit), then ordered by the official
  // most-listened list. Songs the playable catalogue does not carry as
  // originals are not faked with covers.
  const exactArtist = (t: Track) => creditIncludes(t.artist, base.name)
    || (!!t.artistId && t.artistId === id);
  const cleanTop = (t: Track) => !BAD.test(t.title) && !BAD_TOP.test(t.title);
  let rawTop = dedupe([...(d.topSongs || []).map(mapSong).filter(Boolean) as Track[], ...searched]
    .filter(exactArtist).filter(cleanTop));
  // Same-name different artists pollute the pool (Adele: "Eshq"; JUL:
  // a harpist and a Spanish singer share his Saavn row, so his
  // topSongs were classical harp pieces). When the official
  // discography is known, only its real recordings may rank — and
  // NEVER fall back to the unfiltered pool when none match: that
  // fallback is exactly what put the harpist on JUL's page.
  const knownTitles = new Set((official?.topTracks || []).map((t) => coreTitle(t.title)));
  const knownAlbums = new Set((official?.albums || []).map((a) => coreTitle(a.title)));
  const inDiscography = (t: Track) => knownTitles.has(coreTitle(t.title))
    // Album-name match alone is weak when the album is named after the
    // artist: a Spanish "Jul" album titled JUL matched JUL's official
    // album "Jul" and put Spanish songs on the French rapper's page.
    || (!!t.album && coreTitle(t.album) !== norm(base.name)
      && knownAlbums.has(coreTitle(t.album)));
  let discographyPool = knownTitles.size ? rawTop.filter(inDiscography) : rawTop;
  // Discography resolution, latest-album resolution and playable-song
  // discovery are independent: run them together instead of stacking
  // three sequential search batches (Jul: 66 fetches, 11s+ live).
  const discographyJob = (async (): Promise<[Album[], Album[], Album | undefined]> => {
    const latest = latestOff
      ? await withStageDeadline(resolveOfficialAlbum(latestOff, base.name, pool),
          3000, await resolveOfficialAlbum(latestOff, base.name, pool, false))
      : undefined;
    if (official?.albums.length) {
      const offAlbums = official.albums.filter((a) => a.type === 'album');
      const offSingles = official.albums.filter((a) => a.type !== 'album');
      const [albums, singles] = await Promise.all([
        resolveOfficialAlbums(offAlbums, base.name, pool, 2),
        resolveOfficialAlbums(offSingles.slice(0, 12), base.name, pool, 0),
      ]);
      return [albums, singles, latest];
    }
    return [
      [...saavnAlbums].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0)),
      [...saavnSingles].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0)),
      latest,
    ];
  })();
  const discoverJob = official?.topTracks.length && discographyPool.length < 8
    ? discoverArtistSongs(base.name, official.topTracks)
    : Promise.resolve([] as Track[]);
  // YTM artist top shelf in parallel when the playable pool is thin
  // (Jul: 2): fillArtistTopSongs merges it after ranking instead of
  // stacking another serial stage on an already slow page.
  const ytTopJob = discographyPool.length < 8
    ? ytArtistTopTracks(base.name).catch(() => [] as Track[])
    : undefined;
  const [[topAlbums, singles, latest], discovered] = await Promise.all([discographyJob, discoverJob]);
  if (discovered.length) {
    rawTop = dedupe([...rawTop, ...discovered]);
    discographyPool = dedupe([...discographyPool, ...discovered.filter(inDiscography)]);
  }
  if (!discographyPool.length && pool.length) {
    // The artist's own Saavn singles/albums sometimes carry the only
    // playable copies. Their songs still pass the credit + discography
    // gates, so other artists' singles on a conflated row stay out.
    const albumSongs = (await mapBounded(pool.slice(0, 6), 4, async (a) => {
      if (!/^\d+$/.test(a.id)) return [] as Track[];
      const ad = await api<any>(`/api/albums?id=${encodeURIComponent(a.id)}`).catch(() => null);
      return ((ad?.songs || []).map(mapSong).filter(Boolean) as Track[])
        .filter(exactArtist).filter(cleanTop);
    })).flat();
    if (albumSongs.length)
      discographyPool = dedupe([...discographyPool,
        // Album-pool songs must be known official TITLES, not merely
        // on a same-named album (conflated-artist rows, see above).
        ...(knownTitles.size
          ? albumSongs.filter((t) => knownTitles.has(coreTitle(t.title)))
          : albumSongs)]);
  }
  // When the official discography gate already proved every row, a
  // registry re-check of each collab's primary artist only costs
  // seconds and then gets rescued below. Otherwise bound it.
  const filtered = official?.record.verified && knownTitles.size
    ? discographyPool
    : await withStageDeadline(
        filterToRegistry(discographyPool, { query: base.name, explicitArtistQuery: true }),
        3000, discographyPool);
  // Registry judges the PRIMARY artist; a collab whose primary is
  // someone else (Bande organisée — Kofs first, JUL credited) can be
  // dropped even though it is provably this artist's official song.
  // Rescue those: official top title + exact credit is proof enough.
  const keptIds = new Set(filtered.map((t) => t.id));
  const rescued = discographyPool.filter((t) => !keptIds.has(t.id)
    && knownTitles.has(coreTitle(t.title)) && creditIncludes(t.artist, base.name));
  const rankedSaavn = orderByOfficialTop(
    filtered.length || rescued.length ? [...filtered, ...rescued] : discographyPool,
    official?.topTracks || [])
    .slice(0, 15);
  // Thin Top Songs (Jul: 2) fill from YouTube Music videoIds; a full
  // section only gains videoIds on its existing copies.
  const ranked = (await fillArtistTopSongs(
    rankedSaavn, base.name, official?.topTracks || [], ytTopJob))
    .map((t) => official?.record.verified
      ? { ...t, artistVerified: true, artistFans: official.fans, artistSources: official.record.sources }
      : t);
  const [artTop, artAlbums, artSingles, artSimilar, artLatest] = await Promise.all([
    enrichMissingTracks(ranked),
    enrichMissingAlbums(topAlbums),
    enrichMissingAlbums(singles),
    enrichArtistArtwork((d.similarArtists || []).slice(0, 8).map(mapArtist)),
    latest && !latest.cover
      ? enrichAlbumArtwork([latest]).then((x) => x[0]) : Promise.resolve(latest),
  ]);
  if (!artTop.length && !artAlbums.length && !artSingles.length)
    throw new Error('artist-empty'); // error+retry, never a cached blank page
  return {
    artist: {
      ...base,
      cover: official?.image || base.cover,
      followers: official?.fans || d.followerCount,
      verified: !!official?.record.verified,
      latest: artLatest,
    },
    topSongs: artTop,
    topAlbums: artAlbums,
    singles: artSingles,
    similar: artSimilar,
  };
}

/** Artist page when Saavn has no row for the artist at all: official
 *  image/fans/discography + every official top song the playable
 *  catalogue carries as a credited original. Opens with real content
 *  instead of the blank page `ref:` ids used to produce. */
async function getOfficialArtistPage(name: string): Promise<ArtistPage> {
  const official = await withStageDeadline(fetchOfficialArtist(name), 9000, null);
  const offAlbums = (official?.albums || []).filter((a) => a.type === 'album');
  const offSingles = (official?.albums || []).filter((a) => a.type !== 'album').slice(0, 12);
  const latestOff = official ? latestOfficialAlbum(official.albums) : undefined;
  // YTM top shelf alongside Saavn discovery: an official page exists
  // precisely because Saavn is thin for this artist (Jul/Adele).
  const ytTopJob = ytArtistTopTracks(name).catch(() => [] as Track[]);
  const [topAlbums, singles, latest, discovered] = await Promise.all([
    resolveOfficialAlbums(offAlbums, name, [], 2),
    resolveOfficialAlbums(offSingles, name, [], 0),
    latestOff ? withStageDeadline(resolveOfficialAlbum(latestOff, name, []), 3000, undefined) : Promise.resolve(undefined),
    official?.topTracks.length
      ? discoverArtistSongs(name, official.topTracks)
      : Promise.resolve([] as Track[]),
  ]);
  const ranked = (await fillArtistTopSongs(
    orderByOfficialTop(discovered, official?.topTracks || []).slice(0, 15),
    name, official?.topTracks || [], ytTopJob))
    .map((t) => official?.record.verified
      ? { ...t, artistVerified: true, artistFans: official.fans, artistSources: official.record.sources }
      : t);
  const [artTop, artAlbums, artSingles, artLatest] = await Promise.all([
    enrichMissingTracks(ranked),
    enrichMissingAlbums(topAlbums),
    enrichMissingAlbums(singles),
    latest && !latest.cover
      ? enrichAlbumArtwork([latest]).then((x) => x[0]) : Promise.resolve(latest),
  ]);
  if (!artTop.length && !artAlbums.length && !artSingles.length)
    throw new Error('artist-empty');
  return {
    artist: {
      id: `ref:${encodeURIComponent(name)}`, name,
      cover: official?.image || '',
      followers: official?.fans,
      verified: !!official?.record.verified,
      latest: artLatest,
    },
    topSongs: artTop,
    topAlbums: artAlbums,
    singles: artSingles,
    similar: [],
  };
}
export async function getAlbum(id: string): Promise<AlbumPage> {
  if (id.startsWith('ytalbum:')) {
    const [, browseId = '', artistEnc = '', titleEnc = ''] = id.split(':');
    const dec = (x: string) => { try { return decodeURIComponent(x); } catch { return x; } };
    const { ytAlbum } = await import('./ytmusic');
    const page = await ytAlbum(browseId, dec(artistEnc), dec(titleEnc)).catch(() => null);
    if (page && (page.songs.length >= 3 || !dec(artistEnc) || !dec(titleEnc))) return page;
    if (dec(artistEnc) && dec(titleEnc)) {
      // Thin/stub YTM browse: the official tracklist page, with
      // every row matched to a Saavn stream or a YTM videoId.
      const officialPage = await getOfficialAlbum(
        `official:${artistEnc}:${titleEnc}`).catch(() => null);
      if (officialPage && (!page || officialPage.songs.length > page.songs.length))
        return officialPage;
      if (page) return page;
      if (officialPage) return officialPage;
    }
    throw new Error('album-not-found');
  }
  if (id.startsWith('official:')) return getOfficialAlbum(id);
  const d = await api<any>(`/api/albums?id=${encodeURIComponent(id)}`);
  const rawAlbum = { ...mapAlbum(d), description: d.description ? decode(d.description) : undefined };
  const rawSongs = (d.songs || []).map(mapSong).filter(Boolean) as Track[];
  if (!rawSongs.length && rawAlbum.artist && rawAlbum.name) {
    // Catalogue album with no playable rows (streams missing): fall
    // back to the official tracklist + playable matching instead of
    // an empty album page.
    const official = await getOfficialAlbum(
      `official:${encodeURIComponent(rawAlbum.artist)}:${encodeURIComponent(rawAlbum.name)}`);
    return { ...official, album: { ...official.album, id, cover: official.album.cover || rawAlbum.cover } };
  }
  const [album, songs] = await Promise.all([
    enrichAlbumArtwork([rawAlbum]).then((x) => x[0]),
    enrichArtwork(rawSongs),
  ]);
  if (!songs.length) throw new Error('album-empty'); // error+retry, never cached blank
  // Every song on the album shares the official album cover.
  return { album, songs: album.cover ? songs.map((t) => ({ ...t, cover: album.cover })) : songs };
}
/** Album page for an official discography entry the playable catalogue
 *  does not carry as an album (e.g. Adele "21"): official artwork +
 *  official tracklist (Deezer/iTunes), with every track playable in
 *  album order — exact-credit Saavn original where one exists, else
 *  the YouTube Music recording matched to its videoId (album browse
 *  first, per-track search for the rest; playback then runs YTM
 *  stream -> Invidious -> official embed). Only a track neither
 *  catalogue can resolve stays an unavailable row, never replaced
 *  by a cover/karaoke. */
async function getOfficialAlbum(id: string): Promise<AlbumPage> {
  const [, artistEnc = '', titleEnc = ''] = id.split(':');
  const artistName = decodeURIComponent(artistEnc);
  const title = decodeURIComponent(titleEnc);
  const official = await withStageDeadline(fetchOfficialArtist(artistName), 9000, null);
  const off = official?.albums.find((a) => coreTitle(a.title) === coreTitle(title));
  const album: Album = {
    id, name: off?.title || title, artist: artistName, cover: off?.cover || '',
    year: off?.date ? off.date.slice(0, 4) : undefined, songCount: off?.trackCount,
  };
  const clean = (t: Track) => !BAD.test(t.title) && !BAD_TOP.test(t.title);
  // Official tracklist, first playable sweep and the YTM album
  // browse (every track's videoId in 2 requests) run together:
  // Adele "21" is fully playable from the browse alone, while Saavn
  // only ever resolved "Rolling in the Deep".
  const [tracklist, searched, byArtist, ytBrowse] = await Promise.all([
    withStageDeadline(
      fetchOfficialAlbumTracklist(off || { title, date: '', cover: '', type: 'album', source: 'search' }, artistName),
      8000, [] as { title: string; duration: number }[]),
    withStageDeadline(searchSongs(`${title} ${artistName}`, 40), 5000, [] as Track[]),
    withStageDeadline(searchSongs(artistName, 40), 5000, [] as Track[]),
    withStageDeadline(ytAlbumTracks(artistName, title), 9000, [] as Track[]),
  ]);
  const wanted = new Map(tracklist.map((t) => [coreTitle(t.title), t]));
  const accept = (t: Track) => {
    if (!creditIncludes(t.artist, artistName) || !clean(t)) return false;
    const want = wanted.get(coreTitle(t.title));
    if (want) return !want.duration || !t.duration || Math.abs(t.duration - want.duration) <= 12;
    return !!t.album && coreTitle(t.album) === coreTitle(title);
  };
  let songs = dedupe([...searched, ...byArtist].filter(accept));
  // Per-track matching for the rest of the official tracklist:
  // "Rolling in the Deep Adele" finds the original compilation row
  // that album/artist sweeps miss. Bounded + deadline-capped, and
  // partial results still ship when the deadline hits. Rows the YTM
  // album browse already covers skip the deep Saavn search (it only
  // ever re-proved Saavn lacks them, at seconds per album); rows it
  // does not cover get Saavn deep search and per-track YTM match in
  // parallel — Saavn copy wins when both resolve (it gains the
  // videoId), otherwise the YTM track makes the row playable.
  const have = new Set(songs.map((t) => coreTitle(t.title)));
  const missing = tracklist.filter((t) => !have.has(coreTitle(t.title))).slice(0, 24);
  if (missing.length) {
    const ytByTitle = new Map(ytBrowse.map((t) => [coreTitle(t.title), t]));
    const ytMissing = missing.filter((want) => {
      const yt = ytByTitle.get(coreTitle(want.title));
      return !yt || (!!want.duration && !!yt.duration
        && Math.abs(yt.duration - want.duration) > 12);
    });
    const found: Track[] = [];
    const work = mapBounded(ytMissing, 4, async (want) => {
      const hits = await searchSongsRaw(`${want.title} ${artistName}`, 10).catch(() => [] as Track[]);
      const hit = hits.find((t) => coreTitle(t.title) === coreTitle(want.title) && accept(t));
      if (hit) found.push(hit);
    });
    const [, ytFilled] = await Promise.all([
      Promise.race([work, new Promise((r) => setTimeout(r, 7000))]),
      fillYtCatalogTracks(ytMissing.map((want) => ({
        title: want.title, artist: artistName,
        duration: want.duration || undefined, album: title, cover: album.cover,
      })), 7000),
    ]);
    if (found.length) songs = dedupe([...songs, ...found]);
    songs = mergeYtAlbumSongs(songs, [...ytBrowse, ...ytFilled], tracklist, title, official);
  } else {
    // No tracklist (or Saavn covered it): still merge the YTM album
    // so a tracklist-less album opens complete and every copy
    // carries its videoId.
    songs = mergeYtAlbumSongs(songs, ytBrowse, tracklist, title, official);
  }
  // Album order when the official tracklist is known.
  if (tracklist.length) {
    const order = new Map(tracklist.map((t, i) => [coreTitle(t.title), i]));
    songs = [...songs].sort((a, b) =>
      (order.get(coreTitle(a.title)) ?? 999) - (order.get(coreTitle(b.title)) ?? 999));
  } else {
    songs = orderByOfficialTop(songs, official?.topTracks || []);
  }
  const [artAlbum, artSongs] = await Promise.all([
    enrichAlbumArtwork([album]).then((x) => x[0]),
    enrichMissingTracks(songs),
  ]);
  if (!artSongs.length && !tracklist.length) throw new Error('album-empty');
  return {
    album: { ...artAlbum, songCount: tracklist.length || artAlbum.songCount },
    songs: artAlbum.cover ? artSongs.map((t) => ({ ...t, cover: artAlbum.cover })) : artSongs,
    tracklist: tracklist.length ? tracklist : undefined,
  };
}
export async function suggestions(track: Track, limit = 20): Promise<Track[]> {
  if (track.source !== 'saavn') return [];
  const d = await api<any>(`/api/songs/${encodeURIComponent(track.sourceId)}/suggestions?limit=${limit}`);
  const list = Array.isArray(d) ? d : d.results || [];
  return enrichArtwork(dedupe(list.map(mapSong).filter(Boolean) as Track[])
    .filter((t) => t.id !== track.id && !BAD.test(t.title)));
}
export async function resolveSong(id: string, fresh = false): Promise<Track | null> {
  const d = await api<any>(`/api/songs/${encodeURIComponent(id)}`, fresh);
  const row = Array.isArray(d) ? d[0] : d;
  return row ? mapSong(row) : null;
}
export function streamFor(track: Track, quality: string): string | undefined {
  return streamCandidates(track, quality)[0];
}
/** Every playable URL for a track, best first: chosen quality, then
 *  progressively lighter streams (a dead/geo-blocked 320 must never
 *  kill playback when 160/96 work), then anything else the source gave. */
export function streamCandidates(track: Track, quality: string): string[] {
  if (track.source === 'audius') return track.streamUrl ? [track.streamUrl] : [];
  const s = track.streams || {};
  const order = [quality, '160kbps', '96kbps', '320kbps', '48kbps', '12kbps'];
  const out: string[] = [];
  for (const q of order) if (s[q] && !out.includes(s[q])) out.push(s[q]);
  for (const u of Object.values(s)) if (u && !out.includes(u)) out.push(u);
  return out;
}

export interface PlaylistHit { id: string; name: string; cover: string; songCount?: number; language?: string }
export async function searchPlaylists(query: string, limit = 12): Promise<PlaylistHit[]> {
  const data = await api<any>(`/api/search/playlists?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  return (data.results || []).filter((r: any) => r.id && r.name).map((r: any): PlaylistHit => ({
    id: String(r.id), name: decode(r.name), cover: stripYouTubeThumb(img(r.image)), songCount: r.songCount, language: r.language,
  }));
}
export async function getPlaylistTracks(id: string): Promise<Track[]> {
  const d = await api<any>(`/api/playlists?id=${encodeURIComponent(id)}&limit=50`);
  return enrichArtwork(dedupe((d.songs || []).map(mapSong).filter(Boolean) as Track[]));
}
