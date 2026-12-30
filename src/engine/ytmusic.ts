// YouTube Music engine client (LastWave-inspired, clean-room — see
// docs/LASTWAVE_ENGINE.md). Talks only to our own same-origin
// /api/ytmusic route; the browser never calls InnerTube directly
// (no CORS headers upstream, and the route owns validation, rate
// limiting and the playback client ladder).
//
// Health: when the route reports bot_blocked (the usual outcome from
// a datacenter IP such as Vercel's), YTM is marked unavailable for a
// cooldown so search/playback do not pay a slow failure on every
// track — they fall through to Saavn/Audius immediately. A success
// clears the mark. Nothing here ever surfaces an error to the UI:
// every function degrades to empty/null and the existing ladder
// decides what the user sees.
//
// Artwork rule (Mouade): YouTube thumbnails are banned in the UI.
// Tracks from here ship with cover:'' and get official iTunes/Deezer
// artwork from artwork.ts enrichment, or the placeholder.

import type { Album, Artist, ArtistPage, AlbumPage, Track } from '../types';
import { enrichArtwork, enrichAlbumArtwork, enrichArtistArtwork } from './artwork';
import { isLowDataActive } from './lowdata';
import { coreTitle, norm, primaryArtist, stringSimilarity } from './text';

export interface YtItem {
  kind: 'song' | 'artist' | 'album';
  videoId: string | null;
  browseId: string | null;
  title: string;
  artist: string | null;
  artistBrowseId: string | null;
  album: string | null;
  albumBrowseId: string | null;
  duration: number;
  year: string | null;
  explicit: 'explicit' | 'unknown';
}

export interface YtSearchResult {
  tracks: Track[];
  artists: Artist[];
  albums: Album[];
}

export interface YtStream {
  url: string;
  bitrate: number | null;
  mimeType: string | null;
  duration: number | null;
  expiresAt: number | null;
  client: string;
}

/* ---------------- health / cooldown ---------------- */

export const YT_COOLDOWN_MS = 10 * 60_000;
/** Health is per capability, measured live 2026-12-30: from Vercel,
 *  search/next/browse ANSWER while every player client is
 *  bot-blocked. A player bot-block must not disable catalogue
 *  search/radio for the session, and vice versa. */
export type YtScope = 'catalog' | 'player';
const unavailableUntil: Record<YtScope, number> = { catalog: 0, player: 0 };
const lastFailureCode: Record<YtScope, string | null> = { catalog: null, player: null };

export function ytHealth(scope: YtScope = 'catalog', now = Date.now()):
  { available: boolean; retryInMs: number; code: string | null } {
  return {
    available: now >= unavailableUntil[scope],
    retryInMs: Math.max(0, unavailableUntil[scope] - now),
    code: lastFailureCode[scope],
  };
}

export function noteYtFailure(code: string, scope: YtScope = 'catalog', now = Date.now()): void {
  lastFailureCode[scope] = code;
  // Only a bot block earns the long session cooldown; a transient
  // upstream failure retries soon instead of disabling the engine.
  unavailableUntil[scope] = now + (code === 'bot_blocked' ? YT_COOLDOWN_MS : 30_000);
}

export function noteYtSuccess(scope: YtScope = 'catalog'): void {
  unavailableUntil[scope] = 0;
  lastFailureCode[scope] = null;
}

/** Test hook: reset module health + stream cache between cases. */
export function resetYtMusicState(): void {
  unavailableUntil.catalog = 0;
  unavailableUntil.player = 0;
  lastFailureCode.catalog = null;
  lastFailureCode.player = null;
  streamCache.clear();
  matchCache.clear();
}

/* ---------------- transport ---------------- */

const API_BASE = '/api/ytmusic';

/* eslint-disable @typescript-eslint/no-explicit-any */
async function callApi(params: Record<string, string>, ms: number, scope: YtScope = 'catalog'): Promise<any | null> {
  if (!ytHealth(scope).available) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(`${API_BASE}?${new URLSearchParams(params)}`, {
      signal: ctrl.signal,
      headers: { Accept: 'application/json' },
    });
    const json = await res.json().catch(() => null);
    if (!json || typeof json !== 'object') {
      noteYtFailure('upstream', scope);
      return null;
    }
    if (json.ok) {
      noteYtSuccess(scope);
      return json;
    }
    noteYtFailure(String(json.error?.code || 'upstream'), scope);
    return null;
  } catch {
    noteYtFailure('upstream', scope);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/* ---------------- mapping ---------------- */

export function ytItemToTrack(item: YtItem): Track | null {
  if (item.kind !== 'song' || !item.videoId || !item.title) return null;
  return {
    id: `ytmusic:${item.videoId}`,
    source: 'ytmusic',
    sourceId: item.videoId,
    ytVideoId: item.videoId,
    ytArtistId: item.artistBrowseId || undefined,
    ytAlbumId: item.albumBrowseId || undefined,
    title: item.title,
    artist: item.artist || 'Unknown artist',
    album: item.album || undefined,
    cover: '', // never a YouTube thumbnail — official art or placeholder
    duration: item.duration || 0,
    year: item.year || undefined,
    explicit: item.explicit === 'explicit' ? 'explicit' : 'unknown',
    // No verified/official claim from YTM alone: the blue badge still
    // requires iTunes/Deezer reference or registry proof (search.ts).
  };
}

export function ytItemToArtist(item: YtItem): Artist | null {
  if (item.kind !== 'artist' || !item.browseId || !item.title) return null;
  return {
    id: `ytartist:${item.browseId}:${encodeURIComponent(item.title)}`,
    name: item.title,
    cover: '',
  };
}

export function ytItemToAlbum(item: YtItem): Album | null {
  if (item.kind !== 'album' || !item.browseId || !item.title) return null;
  return {
    id: `ytalbum:${item.browseId}:${encodeURIComponent(item.artist || '')}:${encodeURIComponent(item.title)}`,
    name: item.title,
    artist: item.artist || '',
    cover: '',
    year: item.year || undefined,
  };
}

const mapItems = (items: unknown): YtItem[] =>
  (Array.isArray(items) ? items : []).filter(
    (i): i is YtItem => !!i && typeof i === 'object' && typeof (i as YtItem).title === 'string',
  );

/* ---------------- search ---------------- */

export async function searchYtMusic(
  query: string,
  filter: 'all' | 'songs' | 'artists' | 'albums' = 'all',
): Promise<YtSearchResult> {
  const empty: YtSearchResult = { tracks: [], artists: [], albums: [] };
  const q = (query || '').trim();
  if (!q || q.length > 120) return empty;
  const json = await callApi({ action: 'search', q, filter }, 7000);
  if (!json) return empty;
  return {
    tracks: mapItems(json.songs).map(ytItemToTrack).filter((t): t is Track => !!t),
    artists: mapItems(json.artists).map(ytItemToArtist).filter((a): a is Artist => !!a),
    albums: mapItems(json.albums).map(ytItemToAlbum).filter((a): a is Album => !!a),
  };
}

/**
 * Confident YTM match for an existing track (playback: try the YTM
 * stream first when matched). Exact core title + artist agreement,
 * duration within 12s when both known — a wrong match playing a
 * cover is worse than no match, so the bar stays high.
 */
export function ytMatchScore(candidate: Track, title: string, artist: string, duration = 0): number {
  const titleSim = stringSimilarity(coreTitle(candidate.title), coreTitle(title));
  const artistSim = stringSimilarity(primaryArtist(candidate.artist), primaryArtist(artist));
  if (titleSim < 0.85 || artistSim < 0.7) return 0;
  let score = titleSim * 60 + artistSim * 40;
  if (duration && candidate.duration) {
    const d = Math.abs(candidate.duration - duration);
    if (d <= 3) score += 10;
    else if (d > 12) return 0;
  }
  if (/\b(live|cover|karaoke|remix|sped|slowed|nightcore)\b/i.test(candidate.title)
    && !/\b(live|cover|karaoke|remix|sped|slowed|nightcore)\b/i.test(title)) return 0;
  return score;
}

const matchCache = new Map<string, string | null>();
export async function matchYtVideo(track: Track, forPlayback = true): Promise<string | null> {
  if (track.ytVideoId) return track.ytVideoId;
  if (track.source === 'ytmusic') return track.sourceId;
  if (track.source === 'local' || isLowDataActive()) return null;
  // Matching only to play is wasted work while the player scope is
  // bot-blocked/cooled down; radio matching (catalog) still runs.
  if (forPlayback && !ytHealth('player').available) return null;
  const key = `${norm(track.title)}|${norm(primaryArtist(track.artist))}`;
  if (matchCache.has(key)) return matchCache.get(key) || null;
  const { tracks } = await searchYtMusic(`${track.title} ${primaryArtist(track.artist)}`, 'songs');
  const best = tracks
    .map((t) => ({ t, s: ytMatchScore(t, track.title, track.artist, track.duration) }))
    .sort((a, b) => b.s - a.s)[0];
  const videoId = best && best.s >= 85 ? best.t.ytVideoId || null : null;
  // Only cache a real match or a searched-and-not-found answer while
  // the engine is healthy; a bot-blocked null must not stick.
  if (videoId || ytHealth().available) {
    matchCache.set(key, videoId);
    while (matchCache.size > 200) matchCache.delete(matchCache.keys().next().value as string);
  }
  return videoId;
}

/* ---------------- stream resolution ---------------- */

const streamCache = new Map<string, YtStream>();

export async function resolveYtStream(
  videoId: string,
  quality?: 'low' | 'medium' | 'high',
): Promise<YtStream | null> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId || '')) return null;
  const q = quality || (isLowDataActive() ? 'low' : 'high');
  const cacheKey = `${videoId}|${q}`;
  const cached = streamCache.get(cacheKey);
  if (cached && (!cached.expiresAt || cached.expiresAt - Date.now() > 60_000)) return cached;
  const json = await callApi({ action: 'player', videoId, quality: q }, 18_000, 'player');
  if (!json?.url || typeof json.url !== 'string') return null;
  const stream: YtStream = {
    url: json.url,
    bitrate: Number(json.bitrate) || null,
    mimeType: typeof json.mimeType === 'string' ? json.mimeType : null,
    duration: Number(json.duration) || null,
    expiresAt: Number(json.expiresAt) || null,
    client: String(json.client || ''),
  };
  streamCache.set(cacheKey, stream);
  while (streamCache.size > 64) streamCache.delete(streamCache.keys().next().value as string);
  return stream;
}

/* ---------------- radio / next ---------------- */

export async function ytRadio(track: Track, limit = 24): Promise<Track[]> {
  const videoId = await matchYtVideo(track, false).catch(() => null);
  if (!videoId) return [];
  const json = await callApi({ action: 'next', videoId }, 9000);
  if (!json) return [];
  const tracks = mapItems(json.songs)
    .map(ytItemToTrack)
    .filter((t): t is Track => !!t && t.ytVideoId !== videoId)
    .slice(0, limit);
  return tracks.length ? enrichArtwork(tracks).catch(() => tracks) : tracks;
}

/* ---------------- browse: artist / album ---------------- */

export async function ytArtist(browseId: string, fallbackName = ''): Promise<ArtistPage | null> {
  const json = await callApi({ action: 'browse', browseId }, 9000);
  if (!json) return null;
  const name = (typeof json.name === 'string' && json.name) || fallbackName;
  if (!name) return null;
  const songs = mapItems(json.songs).map(ytItemToTrack).filter((t): t is Track => !!t)
    .map((t) => ({ ...t, artist: t.artist === 'Unknown artist' ? name : t.artist }));
  const albums = mapItems(json.albums).map(ytItemToAlbum).filter((a): a is Album => !!a)
    .map((a) => ({ ...a, artist: a.artist || name }));
  const similar = mapItems(json.artists).map(ytItemToArtist).filter((a): a is Artist => !!a)
    .filter((a) => norm(a.name) !== norm(name));
  if (!songs.length && !albums.length) return null;
  const [artSongs, artAlbums, artSimilar, artistArt] = await Promise.all([
    enrichArtwork(songs.slice(0, 15)).catch(() => songs.slice(0, 15)),
    enrichAlbumArtwork(albums).catch(() => albums),
    enrichArtistArtwork(similar.slice(0, 8)).catch(() => similar.slice(0, 8)),
    enrichArtistArtwork([{ id: `ytartist:${browseId}`, name, cover: '' }]).catch(() => [] as Artist[]),
  ]);
  return {
    artist: {
      id: `ytartist:${browseId}:${encodeURIComponent(name)}`,
      name,
      cover: artistArt[0]?.cover || artSongs.find((t) => t.cover)?.cover || '',
      latest: artAlbums[0],
    },
    topSongs: artSongs,
    topAlbums: artAlbums,
    singles: [],
    similar: artSimilar,
  };
}

export async function ytAlbum(
  browseId: string,
  fallbackArtist = '',
  fallbackTitle = '',
): Promise<AlbumPage | null> {
  const json = await callApi({ action: 'browse', browseId }, 9000);
  if (!json) return null;
  const name = (typeof json.name === 'string' && json.name) || fallbackTitle;
  if (!name) return null;
  const songs = mapItems(json.songs).map(ytItemToTrack).filter((t): t is Track => !!t)
    .map((t) => ({
      ...t,
      artist: t.artist === 'Unknown artist' ? fallbackArtist : t.artist,
      album: t.album || name,
    }));
  if (!songs.length) return null;
  const album: Album = {
    id: `ytalbum:${browseId}:${encodeURIComponent(fallbackArtist)}:${encodeURIComponent(name)}`,
    name,
    artist: fallbackArtist || songs[0].artist,
    cover: '',
    songCount: songs.length,
  };
  const [artAlbum, artSongs] = await Promise.all([
    enrichAlbumArtwork([album]).then((x) => x[0]).catch(() => album),
    enrichArtwork(songs).catch(() => songs),
  ]);
  return {
    album: artAlbum,
    songs: artAlbum.cover ? artSongs.map((t) => ({ ...t, cover: artAlbum.cover })) : artSongs,
  };
}
