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
  catalogCache.clear();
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

/** Every credited name in an artist string, plus feat. credits buried
 *  in a title ("Song (feat. Jul)" by SCH is still a Jul recording).
 *  Collabs are how some artists exist in the catalogue at all: Jul's
 *  top songs are credited "Theodora & Jul", "Morad & Jul", … — a
 *  primary-artist-only check erased every one of them. */
export function ytCreditNames(artist: string, title = ''): string[] {
  const split = (s: string) => (s || '')
    .split(/,|&|;|\bfeat\.?\b|\bft\.?\b|\bfeaturing\b|\bwith\b/i)
    .map((x) => x.replace(/[()[\]]/g, ' ').trim())
    .filter(Boolean);
  const names = split(artist);
  const feat = (title || '').match(/\b(?:feat\.?|ft\.?|featuring)\s+([^)\]]+)/i);
  if (feat) names.push(...split(feat[1]));
  return names;
}

/**
 * Artist agreement for a YTM candidate, 0..1. An exact credited-name
 * match (any position in the credit) is proof. Otherwise fuzzy
 * primary-artist similarity — but never for short names and never on
 * a mere prefix/containment: "Jul" is not "JULIINE", and "Adele" is
 * not "Adele - Piano Covers" (stringSimilarity scores both >0.9,
 * which is exactly how a cover channel would steal the match).
 */
export function ytArtistCreditScore(
  candidateArtist: string, wantedArtist: string, candidateTitle = '',
): number {
  const wanted = ytCreditNames(wantedArtist).map(norm).filter(Boolean);
  const credited = ytCreditNames(candidateArtist, candidateTitle).map(norm).filter(Boolean);
  if (!wanted.length || !credited.length) return 0;
  if (credited.some((c) => wanted.includes(c))) return 1;
  const candPrimary = primaryArtist(candidateArtist);
  const wantPrimary = primaryArtist(wantedArtist);
  if (!candPrimary || !wantPrimary) return 0;
  if (candPrimary === wantPrimary) return 1;
  if (Math.min(candPrimary.length, wantPrimary.length) <= 3) return 0;
  if (candPrimary.startsWith(wantPrimary) || wantPrimary.startsWith(candPrimary)
    || candPrimary.includes(wantPrimary) || wantPrimary.includes(candPrimary)) return 0;
  return stringSimilarity(candPrimary, wantPrimary);
}

/**
 * Confident YTM match for an existing track (playback: try the YTM
 * stream first when matched). Exact core title + artist agreement,
 * duration within 12s when both known — a wrong match playing a
 * cover is worse than no match, so the bar stays high.
 */
export function ytMatchScore(
  candidate: Track, title: string, artist: string, duration = 0, album = '',
): number {
  // Strict identity (2026-12-30, "plays wrong songs"): fuzzy title
  // 0.85 + fuzzy artist 0.7 let same-title strangers and near-title
  // songs by the same artist steal the match. Now: exact core title
  // (or >=0.96, punctuation-level), exact credited artist, duration
  // within 8s, and album agreement when both sides name one.
  const candTitle = coreTitle(candidate.title);
  const wantTitle = coreTitle(title);
  const titleSim = stringSimilarity(candTitle, wantTitle);
  if (candTitle !== wantTitle && titleSim < 0.96) return 0;
  const artistSim = ytArtistCreditScore(candidate.artist, artist, candidate.title);
  if (artistSim !== 1) return 0;
  let score = titleSim * 60 + artistSim * 40;
  if (duration && candidate.duration) {
    const d = Math.abs(candidate.duration - duration);
    if (d <= 3) score += 10;
    else if (d > 8) return 0;
    else score -= d;
  }
  if (album && candidate.album) {
    if (coreTitle(candidate.album) === coreTitle(album)) score += 15;
    else score -= 25;
  }
  if (/\b(live|cover|karaoke|remix|sped|slowed|nightcore|tribute|instrumental)\b/i.test(candidate.title)
    && !/\b(live|cover|karaoke|remix|sped|slowed|nightcore|tribute|instrumental)\b/i.test(title)) return 0;
  return score;
}

/** Best confident candidate for a wanted recording, or null. Pure. */
export function pickYtMatch(
  candidates: Track[], want: { title: string; artist: string; duration?: number; album?: string },
): Track | null {
  const best = candidates
    .filter((t) => t.ytVideoId)
    .map((t) => ({ t, s: ytMatchScore(t, want.title, want.artist, want.duration || 0, want.album || '') }))
    .sort((a, b) => b.s - a.s)[0];
  return best && best.s >= 85 ? best.t : null;
}

const matchCache = new Map<string, string | null>();
export async function matchYtVideo(track: Track, _forPlayback = true): Promise<string | null> {
  if (track.ytVideoId) return track.ytVideoId;
  if (track.source === 'ytmusic') return track.sourceId;
  if (track.source === 'local' || isLowDataActive()) return null;
  // Matching is a CATALOGUE search, and catalogue answers from IPs
  // where the player scope is bot-blocked (measured live: search/
  // browse OK, player LOGIN_REQUIRED from Vercel). The videoId is
  // still needed then — Invidious audio and the official embed play
  // from the user's IP — so a player cooldown must never skip
  // matching. Only resolveYtStream is player-scoped.
  const key = `${coreTitle(track.title)}|${norm(primaryArtist(track.artist))}|${track.duration || 0}|${coreTitle(track.album || '')}`;
  if (matchCache.has(key)) return matchCache.get(key) || null;
  const { tracks } = await searchYtMusic(`${track.title} ${primaryArtist(track.artist)}`, 'songs');
  const videoId = pickYtMatch(tracks, track)?.ytVideoId || null;
  // Only cache a real match or a searched-and-not-found answer while
  // the engine is healthy; a bot-blocked null must not stick.
  if (videoId || ytHealth().available) {
    matchCache.set(key, videoId);
    while (matchCache.size > 200) matchCache.delete(matchCache.keys().next().value as string);
  }
  return videoId;
}

/* ---------------- catalogue fill: album / artist tracks ----------------
 * Saavn does not carry every original: Adele "21" resolved only
 * "Rolling in the Deep" (the rest rendered unavailable) and Jul's
 * artist page stopped at 2 top songs. The official tracklist / top
 * list (Deezer/iTunes) says what SHOULD be there; these helpers
 * match each wanted recording to a YouTube Music videoId so the row
 * is a real playable track (YTM stream -> Invidious -> official
 * embed in store.ts), never a cover/karaoke stand-in. */

export interface YtWant {
  title: string;
  artist: string;
  duration?: number;
  album?: string;
  cover?: string;
  year?: string;
}

const catalogCache = new Map<string, Track | null>();

/** One wanted recording -> playable YTM track carrying its videoId,
 *  with the official metadata (title/album/cover) preserved. */
export async function matchYtCatalogTrack(want: YtWant): Promise<Track | null> {
  if (!want.title || !want.artist || isLowDataActive()) return null;
  const key = `${coreTitle(want.title)}|${norm(primaryArtist(want.artist))}|${want.duration || 0}`;
  if (catalogCache.has(key)) return catalogCache.get(key) || null;
  const { tracks } = await searchYtMusic(
    `${want.title} ${primaryArtist(want.artist)}`, 'songs');
  const hit = pickYtMatch(tracks, want);
  const track: Track | null = hit ? {
    ...hit,
    title: want.title,
    // Candidate credit keeps collabs visible ("Theodora & Jul");
    // a bare exact credit keeps the wanted spelling ("Jul", not "JUL"
    // vs "Jul" churn is harmless either way, official wins).
    artist: ytCreditNames(hit.artist).length > 1 ? hit.artist : want.artist,
    album: want.album || hit.album,
    cover: want.cover || '',
    duration: want.duration || hit.duration,
    year: want.year || hit.year,
  } : null;
  if (track || ytHealth().available) {
    catalogCache.set(key, track);
    while (catalogCache.size > 200) catalogCache.delete(catalogCache.keys().next().value as string);
  }
  return track;
}

/** Bounded-concurrency catalogue fill with a deadline: partial
 *  results ship, a slow engine never holds a page hostage. */
export async function fillYtCatalogTracks(
  wants: YtWant[], deadlineMs = 8000,
): Promise<Track[]> {
  const found: Track[] = [];
  if (!wants.length || isLowDataActive()) return found;
  let next = 0;
  const work = Promise.all(Array.from(
    { length: Math.min(4, wants.length) }, async () => {
      while (next < wants.length) {
        const want = wants[next++];
        const hit = await matchYtCatalogTrack(want).catch(() => null);
        if (hit) found.push(hit);
      }
    }));
  await Promise.race([work, new Promise((r) => setTimeout(r, deadlineMs))]);
  return found;
}

/**
 * Whole-album tracks from the YTM album browse page: 2 requests
 * (albums search + browse) instead of one search per track, in album
 * order, every track carrying its videoId. The album candidate must
 * match title + credited artist exactly, and its browse page must
 * actually contain songs — a same-name stranger's album is rejected,
 * never merged. Returns [] when YTM has no such album.
 */
export async function ytAlbumTracks(artist: string, albumTitle: string): Promise<Track[]> {
  if (!artist || !albumTitle) return [];
  const queries = [`${artist} ${albumTitle}`, `${albumTitle} ${artist}`];
  for (const q of queries) {
    const json = await callApi({ action: 'search', q, filter: 'albums' }, 7000);
    if (!json) return [];
    const candidates = mapItems(json.albums).filter((a) =>
      a.browseId && coreTitle(a.title) === coreTitle(albumTitle)
      && ytArtistCreditScore(a.artist || '', artist) === 1).slice(0, 3);
    for (const cand of candidates) {
      const browse = await callApi({ action: 'browse', browseId: cand.browseId! }, 9000);
      if (!browse) continue;
      const songs = mapItems(browse.songs).map(ytItemToTrack)
        .filter((t): t is Track => !!t)
        .map((t) => ({
          ...t,
          artist: t.artist === 'Unknown artist' ? artist : t.artist,
          album: albumTitle,
          ytAlbumId: cand.browseId!,
        }));
      // Browse rows carry no byline on album pages; the exact
      // title+artist album match above is the identity proof. A
      // 1-song "album" browse is a single/stub, not this album.
      if (songs.length >= 2) return songs;
    }
    if (candidates.length) return [];
  }
  return [];
}

/**
 * Artist top songs from the YTM artist browse page. Exact-name
 * candidates are tried in search order and must prove themselves:
 * at least 3 browse songs actually credited to the artist. (Live:
 * "Jul" artists search returns the real Jul first, but the `all`
 * shelf returns a different empty "Jul" channel — name alone is
 * not identity.) Only credited songs ship.
 */
export async function ytArtistTopTracks(artist: string): Promise<Track[]> {
  if (!artist) return [];
  const json = await callApi({ action: 'search', q: artist, filter: 'artists' }, 7000);
  if (!json) return [];
  const candidates = mapItems(json.artists).filter((a) =>
    a.browseId && norm(a.title) === norm(artist)).slice(0, 3);
  for (const cand of candidates) {
    const browse = await callApi({ action: 'browse', browseId: cand.browseId! }, 9000);
    if (!browse) continue;
    const songs = mapItems(browse.songs).map(ytItemToTrack)
      .filter((t): t is Track => !!t)
      .filter((t) => ytArtistCreditScore(t.artist, artist, t.title) === 1);
    if (songs.length >= 3) return songs;
  }
  return [];
}

/* ---------------- stream resolution ---------------- */

const streamCache = new Map<string, YtStream>();

export async function resolveYtStream(
  videoId: string,
  quality?: 'low' | 'medium' | 'high',
  timeoutMs = 18_000,
): Promise<YtStream | null> {
  if (!/^[A-Za-z0-9_-]{11}$/.test(videoId || '')) return null;
  const q = quality || (isLowDataActive() ? 'low' : 'high');
  const cacheKey = `${videoId}|${q}`;
  const cached = streamCache.get(cacheKey);
  if (cached && (!cached.expiresAt || cached.expiresAt - Date.now() > 60_000)) return cached;
  const json = await callApi({ action: 'player', videoId, quality: q }, timeoutMs, 'player');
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
