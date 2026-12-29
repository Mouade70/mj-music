// JioSaavn engine via public jiosaavn-api instances (see docs/ENGINE_HUNT_REA.md).
// Full-length streams are inline in search results (downloadUrl). No previews, ever.
import type { Track, Album, Artist, ArtistPage, AlbumPage, ExplicitState } from '../types';
import { decode } from '../types';
import { LruCache } from './cache';
import { coreTitle, fuzzyCoverage, primaryArtist, stringSimilarity, tokens } from './text';
import { rankTracks } from './rank';
import { fetchOfficialArtist, latestOfficialAlbum, filterToRegistry } from './registry';
import { enrichArtwork, enrichAlbumArtwork, enrichArtistArtwork, stripYouTubeThumb } from './artwork';

export const INSTANCES = [
  'https://saavn.vercel.app',
  'https://saavnx.vercel.app',
  'https://jiosaavnsearch-up.vercel.app',
];
let lastGood = 0;
// MM007: bounded (200 entries, 5 min TTL) instead of an ever-growing Map.
const cache = new LruCache<string, unknown>({ maxEntries: 300, ttlMs: 15 * 60_000 });

const inflightApi = new Map<string, Promise<unknown>>();
async function api<T>(path: string): Promise<T> {
  if (cache.has(path)) return cache.get(path) as T;
  const pending = inflightApi.get(path) as Promise<T> | undefined;
  if (pending) return pending;
  const job = apiFetch<T>(path).finally(() => { if (inflightApi.get(path) === job) inflightApi.delete(path); });
  inflightApi.set(path, job as Promise<unknown>);
  return job;
}
async function apiFetch<T>(path: string): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < INSTANCES.length; i++) {
    const base = INSTANCES[(lastGood + i) % INSTANCES.length];
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 9000);
      const res = await fetch(base + path, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (!json?.success || json.data == null) throw new Error('bad payload');
      lastGood = (lastGood + i) % INSTANCES.length;
      cache.set(path, json.data);
      return json.data as T;
    } catch (e) { lastErr = e; }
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
    artist: primary.map((a: any) => decode(a.name)).join(', ') || 'Unknown artist',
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
  artist: (r.artists?.primary || []).map((a: any) => decode(a.name)).join(', '),
  artistId: r.artists?.primary?.[0]?.id ? String(r.artists.primary[0].id) : undefined,
  cover: stripYouTubeThumb(img(r.image)), year: r.year ? String(r.year) : undefined,
  songCount: r.songCount, language: r.language,
});
export const mapArtist = (r: any): Artist => ({
  id: String(r.id), name: decode(r.name || r.title || ''), cover: stripYouTubeThumb(img(r.image)), role: r.role,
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
    const title = coreTitle(t.title);
    const artist = primaryArtist(t.artist);
    const dup = kept.findIndex(
      (k) =>
        coreTitle(k.title) === title &&
        primaryArtist(k.artist) === artist &&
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

export async function searchSongs(query: string, limit = 30): Promise<Track[]> {
  const data = await api<any>(`/api/search/songs?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  const tracks = (data.results || []).map(mapSong).filter(Boolean) as Track[];
  // Official-first, typo-tolerant ranking (rank.ts). For the full
  // multi-source search with artist verification use search.ts searchAll().
  return rankTracks(dedupe(tracks), query);
}
export async function searchAlbums(query: string, limit = 20): Promise<Album[]> {
  const data = await api<any>(`/api/search/albums?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  const seen = new Set<string>();
  return (data.results || []).map(mapAlbum).filter((a: Album) => {
    const k = a.name.toLowerCase() + a.artist.toLowerCase();
    if (seen.has(k) || !a.cover) return false; seen.add(k); return true;
  });
}
export async function searchArtists(query: string, limit = 20): Promise<Artist[]> {
  const data = await api<any>(`/api/search/artists?query=${encodeURIComponent(query)}&page=0&limit=${limit}`);
  return (data.results || []).map(mapArtist).filter((a: Artist) => a.name && !/publishing|default/i.test(a.name));
}
export async function getArtist(id: string): Promise<ArtistPage> {
  const d = await api<any>(`/api/artists/${encodeURIComponent(id)}`);
  const base = mapArtist(d);
  const topAlbums = (d.topAlbums || []).map(mapAlbum) as Album[];
  const singles = (d.singles || []).map(mapAlbum) as Album[];
  // Official source data (Deezer/iTunes registry): real artist image,
  // real fan count, newest album by release date. Saavn's own cover is
  // often empty/black, followerCount is Saavn-only (Gracie Abrams showed
  // 4,350), and topAlbums[0] is popularity order, not newest (showed a
  // minor 2020 release). All three now come from the official catalogue.
  const official = await fetchOfficialArtist(base.name).catch(() => null);
  const latestOff = official ? latestOfficialAlbum(official.albums) : undefined;
  let latest: Album | undefined;
  if (latestOff) {
    const match = [...topAlbums, ...singles].find(
      (a) => coreTitle(a.name) === coreTitle(latestOff.title));
    if (match) latest = { ...match, name: latestOff.title, cover: latestOff.cover || match.cover, year: latestOff.date.slice(0, 4) };
    else {
      const found = await searchAlbums(`${latestOff.title} ${base.name}`, 6).catch(() => [] as Album[]);
      const hit = found.find((a) => coreTitle(a.name) === coreTitle(latestOff.title));
      latest = hit
        ? { ...hit, cover: latestOff.cover || hit.cover, year: latestOff.date.slice(0, 4) }
        : { id: '', name: latestOff.title, artist: base.name, cover: latestOff.cover, year: latestOff.date.slice(0, 4) };
    }
  }
  const sortedAlbums = [...topAlbums].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
  const rawTop = dedupe((d.topSongs || []).map(mapSong).filter(Boolean) as Track[]);
  const topSongs = (await filterToRegistry(rawTop, { query: base.name, explicitArtistQuery: true }))
    .map((t) => official?.record.verified
      ? { ...t, artistVerified: true, artistFans: official.fans, artistSources: official.record.sources }
      : t);
  const [artTop, artAlbums, artSingles, artSimilar, artLatest] = await Promise.all([
    enrichArtwork(topSongs.length ? topSongs : rawTop),
    enrichAlbumArtwork(sortedAlbums),
    enrichAlbumArtwork([...singles].sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0))),
    enrichArtistArtwork((d.similarArtists || []).map(mapArtist)),
    latest ? enrichAlbumArtwork([latest]).then((x) => x[0]) : Promise.resolve(undefined),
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
export async function getAlbum(id: string): Promise<AlbumPage> {
  const d = await api<any>(`/api/albums?id=${encodeURIComponent(id)}`);
  const rawAlbum = { ...mapAlbum(d), description: d.description ? decode(d.description) : undefined };
  const [album, songs] = await Promise.all([
    enrichAlbumArtwork([rawAlbum]).then((x) => x[0]),
    enrichArtwork((d.songs || []).map(mapSong).filter(Boolean) as Track[]),
  ]);
  // Every song on the album shares the official album cover.
  return { album, songs: album.cover ? songs.map((t) => ({ ...t, cover: album.cover })) : songs };
}
export async function suggestions(track: Track, limit = 20): Promise<Track[]> {
  if (track.source !== 'saavn') return [];
  const d = await api<any>(`/api/songs/${encodeURIComponent(track.sourceId)}/suggestions?limit=${limit}`);
  const list = Array.isArray(d) ? d : d.results || [];
  return enrichArtwork(dedupe(list.map(mapSong).filter(Boolean) as Track[])
    .filter((t) => t.id !== track.id && !BAD.test(t.title)));
}
export async function resolveSong(id: string): Promise<Track | null> {
  const d = await api<any>(`/api/songs/${encodeURIComponent(id)}`);
  const row = Array.isArray(d) ? d[0] : d;
  return row ? mapSong(row) : null;
}
export function streamFor(track: Track, quality: string): string | undefined {
  if (track.source === 'audius') return track.streamUrl;
  const s = track.streams || {};
  return s[quality] || s['160kbps'] || s['320kbps'] || s['96kbps'] || Object.values(s)[0];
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
