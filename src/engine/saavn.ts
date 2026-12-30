// JioSaavn engine via public jiosaavn-api instances (see docs/ENGINE_HUNT_REA.md).
// Full-length streams are inline in search results (downloadUrl). No previews, ever.
import type { Track, Album, Artist, ArtistPage, AlbumPage, ExplicitState } from '../types';
import { decode } from '../types';
import { LruCache } from './cache';
import { canonicalTrackKey, cleanArtistName, coreTitle, fuzzyCoverage, norm, primaryArtist, stringSimilarity, tokens } from './text';
import { rankTracks } from './rank';
import { fetchOfficialArtist, fetchOfficialAlbumTracklist, latestOfficialAlbum, filterToRegistry, orderByOfficialTop, type OfficialAlbum } from './registry';
import { enrichArtwork, enrichAlbumArtwork, enrichArtistArtwork, stripYouTubeThumb } from './artwork';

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
  let lastErr: unknown;
  const ordered = INSTANCES.map((_, i) => INSTANCES[(lastGood + i) % INSTANCES.length]);
  const usable = ordered.filter((b) => (instanceDownUntil.get(b) || 0) <= Date.now());
  for (const base of usable.length ? usable : ordered) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 8000);
    try {
      const res = await fetch(base + path, { signal: ctrl.signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json?.success || json.data == null) throw new Error('bad payload');
      lastGood = INSTANCES.indexOf(base);
      instanceDownUntil.delete(base);
      cache.set(path, json.data);
      return json.data as T;
    } catch (e) { lastErr = e; instanceDownUntil.set(base, Date.now() + 45_000); } finally {
      // Always release the timer — including fetch/JSON failures, where
      // the old success-path clearTimeout was never reached.
      clearTimeout(timer);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('All music sources are unreachable');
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
  if (BAD.test(t.title) && !BAD.test(title)) score -= 12;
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
  return mapBounded(list, 4, (off) => {
    const inPool = pool.some((a) => coreTitle(a.name) === coreTitle(off.title));
    const allow = inPool || budget-- > 0;
    return resolveOfficialAlbum(off, artistName, pool, allow);
  });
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
  const work = mapBounded(titles, 4, async (title) => {
    let hits = accept(await searchSongsRaw(title, 10).catch(() => [] as Track[]), title);
    if (!hits.length)
      hits = accept(await searchSongsRaw(`${title} ${artistName}`, 10).catch(() => [] as Track[]), title);
    found.push(...hits);
  });
  await Promise.race([work, new Promise((r) => setTimeout(r, 9000))]);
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

export async function getArtist(id: string): Promise<ArtistPage> {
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
    fetchOfficialArtist(base.name).catch(() => null),
    searchSongs(base.name, 40).catch(() => [] as Track[]),
  ]);
  const pool = [...saavnAlbums, ...saavnSingles];
  const latestOff = official ? latestOfficialAlbum(official.albums) : undefined;
  const latest = latestOff ? await resolveOfficialAlbum(latestOff, base.name, pool) : undefined;

  // Discography: every official album, newest first, official artwork;
  // singles/EPs in their own section. Saavn-only entries are kept only
  // when no official discography exists (its singles list is junk-prone).
  let topAlbums: Album[]; let singles: Album[];
  if (official?.albums.length) {
    const offAlbums = official.albums.filter((a) => a.type === 'album');
    const offSingles = official.albums.filter((a) => a.type !== 'album');
    [topAlbums, singles] = await Promise.all([
      resolveOfficialAlbums(offAlbums, base.name, pool, 6),
      resolveOfficialAlbums(offSingles.slice(0, 12), base.name, pool, 4),
    ]);
  } else {
    topAlbums = [...saavnAlbums].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
    singles = [...saavnSingles].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
  }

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
  if (official?.topTracks.length && discographyPool.length < 8) {
    const discovered = await discoverArtistSongs(base.name, official.topTracks);
    if (discovered.length) {
      rawTop = dedupe([...rawTop, ...discovered]);
      discographyPool = dedupe([...discographyPool, ...discovered.filter(inDiscography)]);
    }
  }
  if (discographyPool.length < 5 && pool.length) {
    // The artist's own Saavn singles/albums sometimes carry the only
    // playable copies. Their songs still pass the credit + discography
    // gates, so other artists' singles on a conflated row stay out.
    const albumSongs = (await mapBounded(pool.slice(0, 10), 4, async (a) => {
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
  const filtered = await filterToRegistry(discographyPool, { query: base.name, explicitArtistQuery: true });
  // Registry judges the PRIMARY artist; a collab whose primary is
  // someone else (Bande organisée — Kofs first, JUL credited) can be
  // dropped even though it is provably this artist's official song.
  // Rescue those: official top title + exact credit is proof enough.
  const keptIds = new Set(filtered.map((t) => t.id));
  const rescued = discographyPool.filter((t) => !keptIds.has(t.id)
    && knownTitles.has(coreTitle(t.title)) && creditIncludes(t.artist, base.name));
  const ranked = orderByOfficialTop(
    filtered.length || rescued.length ? [...filtered, ...rescued] : discographyPool,
    official?.topTracks || [])
    .slice(0, 15)
    .map((t) => official?.record.verified
      ? { ...t, artistVerified: true, artistFans: official.fans, artistSources: official.record.sources }
      : t);
  const [artTop, artAlbums, artSingles, artSimilar, artLatest] = await Promise.all([
    enrichMissingTracks(ranked),
    enrichMissingAlbums(topAlbums),
    enrichMissingAlbums(singles),
    enrichArtistArtwork((d.similarArtists || []).map(mapArtist)),
    latest && !latest.cover
      ? enrichAlbumArtwork([latest]).then((x) => x[0]) : Promise.resolve(latest),
  ]);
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
  const official = await fetchOfficialArtist(name).catch(() => null);
  const offAlbums = (official?.albums || []).filter((a) => a.type === 'album');
  const offSingles = (official?.albums || []).filter((a) => a.type !== 'album').slice(0, 12);
  const latestOff = official ? latestOfficialAlbum(official.albums) : undefined;
  const [topAlbums, singles, latest, discovered] = await Promise.all([
    resolveOfficialAlbums(offAlbums, name, [], 8),
    resolveOfficialAlbums(offSingles, name, [], 4),
    latestOff ? resolveOfficialAlbum(latestOff, name, []) : Promise.resolve(undefined),
    official?.topTracks.length
      ? discoverArtistSongs(name, official.topTracks)
      : Promise.resolve([] as Track[]),
  ]);
  const ranked = orderByOfficialTop(discovered, official?.topTracks || []).slice(0, 15)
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
  if (id.startsWith('official:')) return getOfficialAlbum(id);
  const d = await api<any>(`/api/albums?id=${encodeURIComponent(id)}`);
  const rawAlbum = { ...mapAlbum(d), description: d.description ? decode(d.description) : undefined };
  const [album, songs] = await Promise.all([
    enrichAlbumArtwork([rawAlbum]).then((x) => x[0]),
    enrichArtwork((d.songs || []).map(mapSong).filter(Boolean) as Track[]),
  ]);
  // Every song on the album shares the official album cover.
  return { album, songs: album.cover ? songs.map((t) => ({ ...t, cover: album.cover })) : songs };
}
/** Album page for an official discography entry the playable catalogue
 *  does not carry as an album (e.g. Adele "25"): official artwork +
 *  official tracklist, with every track that resolves to an exact-artist
 *  original stream playable. Unresolvable tracks are omitted, never
 *  replaced by covers. */
async function getOfficialAlbum(id: string): Promise<AlbumPage> {
  const [, artistEnc = '', titleEnc = ''] = id.split(':');
  const artistName = decodeURIComponent(artistEnc);
  const title = decodeURIComponent(titleEnc);
  const official = await fetchOfficialArtist(artistName).catch(() => null);
  const off = official?.albums.find((a) => coreTitle(a.title) === coreTitle(title));
  const album: Album = {
    id, name: off?.title || title, artist: artistName, cover: off?.cover || '',
    year: off?.date ? off.date.slice(0, 4) : undefined, songCount: off?.trackCount,
  };
  // Official tracklist titles for this album from the most-listened list
  // plus a catalogue search of the artist, exact-artist originals only.
  const wanted = new Set((official?.topTracks || [])
    .filter((t) => t.album && coreTitle(t.album) === coreTitle(title))
    .map((t) => coreTitle(t.title)));
  const searched = await searchSongs(`${title} ${artistName}`, 40).catch(() => [] as Track[]);
  const byArtist = await searchSongs(artistName, 40).catch(() => [] as Track[]);
  const songs = dedupe([...searched, ...byArtist].filter((t) =>
    primaryArtist(t.artist) === primaryArtist(artistName)
    && !BAD.test(t.title) && !/\b(unofficial|remix|live|karaoke|tribute|cover)\b/i.test(t.title)
    && ((t.album && coreTitle(t.album) === coreTitle(title)) || wanted.has(coreTitle(t.title)))));
  const ordered = orderByOfficialTop(songs, official?.topTracks || []);
  const [artAlbum, artSongs] = await Promise.all([
    enrichAlbumArtwork([album]).then((x) => x[0]),
    enrichArtwork(ordered),
  ]);
  const tracklist = !artSongs.length && off?.collectionId
    ? await fetchOfficialAlbumTracklist(off.collectionId).catch(() => [])
    : undefined;
  return {
    album: artAlbum,
    songs: artAlbum.cover ? artSongs.map((t) => ({ ...t, cover: artAlbum.cover })) : artSongs,
    tracklist: tracklist?.length ? tracklist : undefined,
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
