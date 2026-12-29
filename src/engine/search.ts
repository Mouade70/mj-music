// Multi-source search: Saavn (playable) + Audius (playable) verified and
// enriched against iTunes + Deezer reference catalogues (metadata only —
// their previews are NEVER used; full songs come from Saavn/Audius only).
//
// Why: Saavn alone (the old search) has three verified-live failure modes:
//  1. Arabic artists are near-absent/mislabelled — "Amr Diab" returns DJ
//     Kantik mixes, "عمرو دياب" returns 47-second junk; iTunes/Deezer know
//     the real catalogue (Tamly Maak, Nour El Ein, Qusad Einy…) and Saavn
//     can play some of it when asked by exact title+artist (Qusad Einy ✓).
//  2. Same-title covers/karaoke compete with the official recording with
//     nothing to tell them apart; a reference match identifies the real one.
//  3. No genre/explicit metadata, so filtering was impossible.
// iTunes Search API is CORS-open; Deezer has no CORS header, so in the
// browser it is read via JSONP (same technique as global.ts), plain fetch
// outside a browser. All sources run in parallel with timeouts and
// allSettled semantics: one source down degrades, never breaks, search.

import { normalizeExplicitState, type Album, type Artist, type ExplicitState, type Track } from '../types';
import { searchAlbums, searchArtists, searchSongs, searchPlaylists, dedupe, mapSong, type PlaylistHit } from './saavn';
import { searchAudius } from './audius';
import { rankTracks, splitOfficial, queryCoverage, type RankedTrack } from './rank';
import { keepOriginals, nonOriginalReason } from './originals';
import { filterToRegistry, verifyArtists, artistKey } from './registry';
import { enrichArtwork, enrichAlbumArtwork, enrichArtistArtwork, officialRefCover, stripYouTubeThumb } from './artwork';
import type { EnrichedTrack } from './filters';
import {
  coreTitle,
  hasArabic,
  norm,
  primaryArtist,
  queryVariants,
  stringSimilarity,
  tokens,
  fuzzyCoverage,
  transliterateArabic,
} from './text';

/** An official-catalogue reference row (metadata only, never playable). */
export interface RefTrack {
  title: string;
  artist: string;
  album?: string;
  cover: string;
  duration: number; // seconds
  genre?: string;
  explicit: ExplicitState;
  year?: string;
  rank?: number; // Deezer rank / iTunes position-derived
  source: 'itunes' | 'deezer';
}

export interface SearchResult {
  query: string;
  /** All playable hits, official-first ranked, deduped across sources. */
  tracks: RankedTrack[];
  official: RankedTrack[];
  more: RankedTrack[];
  albums: Album[];
  artists: Artist[];
  playlists: PlaylistHit[];
  /** Spotify-style mixed top result: best artist or best song. */
  topResult: { kind: 'artist'; artist: Artist } | { kind: 'song'; track: RankedTrack } | null;
  /** Autocomplete / "did you mean" strings for the UI. */
  suggestions: string[];
  /** Spelling correction when the query looks typo'd, e.g. beliver→Believer. */
  correctedQuery?: string;
  /** Reference rows used for verification (debug/UI "verified" badges). */
  refs: RefTrack[];
  /** Per-source outcome, so the UI can be honest about partial results. */
  sources: Record<'saavn' | 'audius' | 'itunes' | 'deezer', 'ok' | 'empty' | 'failed'>;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

async function fetchJson(url: string, ms = 9000): Promise<any> {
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

const upscale = (url: string) => url.replace(/\/\d+x\d+bb\.(jpg|png)/i, '/1000x1000bb.$1');

/** MM005: iTunes trackExplicitness — 'cleaned'/'notExplicit' are confirmed clean. */
export function itunesExplicitState(value: unknown): ExplicitState {
  if (value === 'explicit') return 'explicit';
  if (value === 'cleaned' || value === 'notExplicit') return 'clean';
  return 'unknown';
}

/** MM005: Deezer explicit_lyrics — only a present boolean is evidence. */
export function deezerExplicitState(value: unknown): ExplicitState {
  if (value === true) return 'explicit';
  if (value === false) return 'clean';
  return 'unknown';
}

/** iTunes reference search (CORS: *). Handles Arabic queries natively. */
export async function searchItunesRefs(query: string, limit = 15): Promise<RefTrack[]> {
  const url =
    'https://itunes.apple.com/search?' +
    new URLSearchParams({ term: query, media: 'music', entity: 'song', limit: String(limit) });
  const json = await fetchJson(url);
  return (json.results || [])
    .filter((r: any) => r.trackName && r.artistName)
    .map(
      (r: any, i: number): RefTrack => ({
        title: r.trackName,
        artist: r.artistName,
        album: r.collectionName || undefined,
        cover: upscale(r.artworkUrl100 || ''),
        duration: r.trackTimeMillis ? Math.round(r.trackTimeMillis / 1000) : 0,
        genre: r.primaryGenreName || undefined,
        explicit: itunesExplicitState(r.trackExplicitness),
        year: r.releaseDate ? String(r.releaseDate).slice(0, 4) : undefined,
        rank: 1_000_000 - i * 10_000,
        source: 'itunes',
      }),
    );
}

/** Deezer JSONP read (browser) — api.deezer.com sends no CORS header. */
function deezerJsonp(url: string, ms = 9000): Promise<any> {
  return new Promise((resolve, reject) => {
    const cb = `__mjDeezerSearch${Date.now()}${Math.floor(Math.random() * 1e6)}`;
    const script = document.createElement('script');
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Deezer search timed out'));
    }, ms);
    const cleanup = () => {
      clearTimeout(timer);
      delete (window as any)[cb];
      script.remove();
    };
    (window as any)[cb] = (data: any) => {
      cleanup();
      resolve(data);
    };
    script.onerror = () => {
      cleanup();
      reject(new Error('Deezer search unreachable'));
    };
    script.src = `${url}${url.includes('?') ? '&' : '?'}output=jsonp&callback=${cb}`;
    document.head.appendChild(script);
  });
}

/** Deezer reference search: strong typo tolerance + explicit flags + rank. */
export async function searchDeezerRefs(query: string, limit = 15): Promise<RefTrack[]> {
  const url = `https://api.deezer.com/search?q=${encodeURIComponent(query)}&limit=${limit}`;
  const json = typeof document !== 'undefined' ? await deezerJsonp(url) : await fetchJson(url);
  if (json?.error) throw new Error('Deezer search error');
  return (json.data || [])
    .filter((r: any) => r.title && r.artist?.name)
    .map(
      (r: any): RefTrack => ({
        title: r.title,
        artist: r.artist.name,
        album: r.album?.title || undefined,
        cover: r.album?.cover_xl || r.album?.cover_big || r.album?.cover_medium || '',
        duration: r.duration || 0,
        explicit: deezerExplicitState(r.explicit_lyrics),
        rank: r.rank || undefined,
        source: 'deezer',
      }),
    );
}

/** How well a playable track matches a reference row, 0..1-ish. */
export function refMatchScore(t: Track, ref: RefTrack): number {
  const titleSim = stringSimilarity(coreTitle(t.title), coreTitle(ref.title));
  const artistSim = stringSimilarity(primaryArtist(t.artist), primaryArtist(ref.artist));
  if (titleSim < 0.75 || artistSim < 0.6) return 0;
  let score = titleSim * 0.55 + artistSim * 0.45;
  if (t.duration && ref.duration) {
    const d = Math.abs(t.duration - ref.duration);
    if (d <= 3) score += 0.15;
    else if (d <= 8) score += 0.05;
    else if (d > 25) score -= 0.35; // live/extended/cover-length mismatch
  }
  return score;
}

/**
 * Attach verification + metadata from reference rows onto playable tracks.
 * A track is `verified` only on a strong title+artist(+duration) match —
 * the artist-verification step that separates the official recording from
 * same-title covers.
 */
export function verifyAgainstRefs(tracks: EnrichedTrack[], refs: RefTrack[]): EnrichedTrack[] {
  return tracks.map((t) => {
    let best: { ref: RefTrack; score: number } | null = null;
    const by = new Set<string>(t.verifiedBy || []);
    for (const ref of refs) {
      const score = refMatchScore(t, ref);
      if (score >= 0.82) by.add(ref.source);
      if (!best || score > best.score) best = { ref, score };
    }
    if (!best || best.score < 0.82) return t;
    const ref = best.ref;
    return {
      ...t,
      verified: true,
      verifiedBy: [...by],
      genre: t.genre || ref.genre,
      // MM005: a reference only fills in `unknown`; a known state from the
      // playable source is never overwritten by the reference catalogue.
      explicit:
        normalizeExplicitState(t.explicit) === 'unknown'
          ? ref.explicit
          : normalizeExplicitState(t.explicit),
      year: t.year || ref.year,
      album: t.source === 'saavn' && t.album ? t.album : ref.album || t.album,
      cover: officialRefCover(t, refs) || stripYouTubeThumb(t.cover),
      refRank: Math.max(t.refRank || 0, ref.rank || 0) || undefined,
    };
  });
}

/** Cross-source dedupe: same recording on Saavn+Aaudius keeps the better row. */
export function dedupeAcrossSources(tracks: EnrichedTrack[]): EnrichedTrack[] {
  const kept: EnrichedTrack[] = [];
  const quality = (t: EnrichedTrack) =>
    (t.verified ? 4 : 0) + (t.source === 'saavn' ? 2 : 0) + Math.min(1, (t.playCount || 0) / 1e7);
  for (const t of tracks) {
    const dup = kept.findIndex(
      (k) =>
        coreTitle(k.title) === coreTitle(t.title) &&
        primaryArtist(k.artist) === primaryArtist(t.artist) &&
        Math.abs(k.duration - t.duration) <= 4,
    );
    if (dup === -1) kept.push(t);
    else if (quality(t) > quality(kept[dup])) {
      kept[dup] = {
        ...t,
        genre: t.genre || kept[dup].genre,
        mood: t.mood || kept[dup].mood,
        explicit:
          normalizeExplicitState(t.explicit) === 'unknown'
            ? normalizeExplicitState(kept[dup].explicit)
            : normalizeExplicitState(t.explicit),
      };
    } else {
      kept[dup] = {
        ...kept[dup],
        genre: kept[dup].genre || t.genre,
        mood: kept[dup].mood || t.mood,
        verified: kept[dup].verified || t.verified,
        explicit:
          normalizeExplicitState(kept[dup].explicit) === 'unknown'
            ? normalizeExplicitState(t.explicit)
            : normalizeExplicitState(kept[dup].explicit),
      };
    }
  }
  return kept;
}

function buildSuggestions(
  query: string,
  refs: RefTrack[],
  artists: Artist[],
  tracks: RankedTrack[],
): { suggestions: string[]; correctedQuery?: string } {
  const out: string[] = [];
  const seen = new Set<string>();
  const push = (s?: string) => {
    const v = (s || '').trim();
    if (v && !seen.has(norm(v)) && norm(v) !== norm(query)) {
      seen.add(norm(v));
      out.push(v);
    }
  };
  // Typo correction: best reference title is a near-miss spelling of query.
  let correctedQuery: string | undefined;
  const qTokens = tokens(query);
  for (const ref of refs.slice(0, 5)) {
    const sim = fuzzyCoverage(qTokens, tokens(ref.title));
    if (sim >= 0.7 && sim < 1 && norm(ref.title) !== norm(query) && qTokens.length <= 3) {
      correctedQuery = ref.title;
      break;
    }
  }
  if (correctedQuery) push(correctedQuery);
  for (const ref of refs.slice(0, 6)) push(`${ref.title} — ${ref.artist}`);
  for (const a of artists.slice(0, 3)) {
    if (stringSimilarity(a.name, query) >= 0.45) push(a.name);
  }
  for (const t of tracks.slice(0, 4)) push(`${t.title} — ${t.artist}`);
  if (hasArabic(query)) push(transliterateArabic(query));
  return { suggestions: out.slice(0, 8), correctedQuery };
}

/** Famous first: reference-catalogue presence + name match order artists. */
export function sortArtistsByFame(artists: Artist[], query: string, refs: RefTrack[] = []): Artist[] {
  const refCount = new Map<string, number>();
  for (const r of refs) refCount.set(norm(primaryArtist(r.artist)), (refCount.get(norm(primaryArtist(r.artist))) || 0) + 1);
  const variants = queryVariants(query);
  return [...artists].sort((a, b) => {
    const score = (x: Artist) =>
      Math.max(...variants.map((v) => stringSimilarity(x.name, v)), 0) * 50 +
      (refCount.get(norm(primaryArtist(x.name))) || 0) * 12 + (x.cover ? 2 : 0);
    return score(b) - score(a);
  });
}
/** Spotify mixed Top Result: exact/famous artist beats a song, else best song. */
export function pickTopResult(query: string, tracks: RankedTrack[], artists: Artist[]):
  SearchResult['topResult'] {
  const variants = queryVariants(query);
  const bestArtist = artists[0];
  const artistSim = bestArtist ? Math.max(...variants.map((v) => stringSimilarity(bestArtist.name, v)), 0) : 0;
  const bestTrack = tracks[0];
  if (bestArtist && artistSim >= 0.82 && (!bestTrack || artistSim * 100 >= bestTrack.score - 15))
    return { kind: 'artist', artist: bestArtist };
  if (bestTrack) return { kind: 'song', track: bestTrack };
  return bestArtist ? { kind: 'artist', artist: bestArtist } : null;
}
export interface SearchOptions {
  limit?: number;
  /** Artists from the user's listening history (personalisation boost). */
  boostArtists?: string[];
  /** Also fetch albums/artists shelves (default true). */
  shelves?: boolean;
  /** Resolve top reference rows missing from playable results via Saavn. */
  discover?: boolean;
}

/**
 * Full search. Drop-in richer replacement for App.tsx's current
 * searchSongs+searchAudius+searchAlbums+searchArtists+rankTracks dance:
 *   const { official, more, albums, artists, suggestions } = await searchAll(q)
 */
export async function searchAll(query: string, opts: SearchOptions = {}): Promise<SearchResult> {
  const q = (query || '').trim();
  const limit = opts.limit ?? 30;
  const variants = queryVariants(q);
  const latin = variants[1]; // transliteration when query is Arabic
  const latinVariants = variants.slice(1, 4);
  const empty: SearchResult = {
    query: q,
    tracks: [],
    official: [],
    more: [],
    albums: [],
    artists: [],
    playlists: [],
    topResult: null,
    suggestions: [],
    refs: [],
    sources: { saavn: 'empty', audius: 'empty', itunes: 'empty', deezer: 'empty' },
  };
  if (!q) return empty;

  const settled = await Promise.allSettled([
    // Saavn catalogue is Latin-spelled for Arabic artists: query both forms.
    Promise.all([
      searchSongs(q, limit),
      ...latinVariants.map((v) => searchSongs(v, limit).catch(() => [] as Track[])),
    ]).then((lists) => dedupe(lists.flat())),
    searchAudius(latin || q, 10),
    // iTunes understands Arabic natively; Deezer prefers Latin.
    searchItunesRefs(q, 15),
    searchDeezerRefs(latin || q, 15),
    opts.shelves === false ? Promise.resolve([] as Album[]) : searchAlbums(latin || q, 12),
    opts.shelves === false ? Promise.resolve([] as Artist[]) : searchArtists(latin || q, 10),
    opts.shelves === false ? Promise.resolve([] as PlaylistHit[]) : searchPlaylists(latin || q, 12),
  ]);
  const [saavnR, audiusR, itunesR, deezerR, albumsR, artistsR, playlistsR] = settled;
  const value = <T,>(r: PromiseSettledResult<T>, fallback: T): T =>
    r.status === 'fulfilled' ? r.value : fallback;

  const saavn = value(saavnR, [] as Track[]);
  const audius = value(audiusR, [] as EnrichedTrack[]);
  const refs = [...value(itunesR, [] as RefTrack[]), ...value(deezerR, [] as RefTrack[])];
  const albums = value(albumsR, [] as Album[]).filter((a) =>
    !nonOriginalReason({ title: a.name, artist: a.artist }, q) &&
    Math.max(...variants.map((v) => stringSimilarity(`${a.name} ${a.artist}`, v)), 0) >= 0.4);
  const artists = sortArtistsByFame(
    value(artistsR, [] as Artist[]).filter((a) => !nonOriginalReason({ title: '', artist: a.name }, q)).filter((a) =>
      Math.max(...variants.map((v) => stringSimilarity(a.name, v)), 0) >= 0.8 ||
      refs.some((r) => norm(primaryArtist(r.artist)) === norm(primaryArtist(a.name)))),
    q, refs);
  const playlists = value(playlistsR, [] as PlaylistHit[])
    .filter((pl) => Math.max(...variants.map((v) => stringSimilarity(pl.name, v)), 0) >= 0.4)
    .sort((a, b) => (b.songCount || 0) - (a.songCount || 0));

  let playable: EnrichedTrack[] = keepOriginals(dedupeAcrossSources([...saavn, ...audius]), q);
  playable = verifyAgainstRefs(playable, refs);

  // Discovery: top reference recordings with no playable match yet — ask
  // Saavn by exact "title artist" and accept only a verified-grade match.
  // This is what surfaces e.g. Amr Diab's Qusad Einy; cover-only titles
  // (Tamally Maak on Saavn) are honestly dropped, never faked.
  if (opts.discover !== false && refs.length) {
    const missing = refs
      .filter((ref) => !playable.some((t) => refMatchScore(t, ref) >= 0.82))
      .slice(0, 4);
    if (missing.length) {
      const found = await Promise.all(
        missing.map(async (ref) => {
          const hits = await searchSongs(`${ref.title} ${ref.artist}`, 8).catch(
            () => [] as Track[],
          );
          const verified = verifyAgainstRefs(hits, [ref]).filter((t) => t.verified);
          return verified[0] || null;
        }),
      );
      const extra = found.filter((t): t is EnrichedTrack => !!t);
      if (extra.length) {
        playable = verifyAgainstRefs(dedupeAcrossSources([...playable, ...extra]), refs);
      }
    }
  }

  // Verified Artist Registry: unknown-artist (AI flood) tracks are dropped
  // from search default; only reference-verified recordings, registry
  // artists with a real discography title, or the exact artist the user
  // typed survive. When refs identify the intended artist, same-title
  // junk by other artists must be a verified recording to stay.
  playable = await filterToRegistry(playable, { query: q, explicitArtistQuery: true });
  if (refs.length) {
    const refArtists = new Set(refs.map((r) => artistKey(r.artist)));
    const qKey = artistKey(q);
    playable = playable.filter((t) =>
      t.verified || refArtists.has(artistKey(t.artist)) || artistKey(t.artist) === qKey ||
      !refs.some((r) => artistKey(r.artist) === qKey));
  }

  // Offline / all-instances-down: search the bundled catalogue instead of
  // showing a dead "Search failed" (glitch hunt 2026-12-28).
  if (!playable.length && typeof fetch !== 'undefined') {
    try {
      const f = await (await fetch('/data/fallback.json')).json();
      const rows = dedupe(((f.chart || []).map(mapSong).filter(Boolean) as Track[]));
      playable = rows.filter((t) => queryCoverage(t, variants) >= 0.34) as EnrichedTrack[];
    } catch { /* keep empty */ }
  }
  const verifiedArtists = refs.map((r) => r.artist);
  // Rank against the typo correction too, so "beliver" ranks the real
  // "Believer" as an exact match instead of an obscure exact-typo title.
  const pre = buildSuggestions(q, refs, artists, []);
  const rankQueries = [...variants, ...(pre.correctedQuery ? [pre.correctedQuery] : [])];
  const tracks = rankTracks(
    playable,
    q,
    verifiedArtists,
    pre.correctedQuery ? [pre.correctedQuery] : [],
    opts.boostArtists || [],
  )
    // Relevance threshold: drop catalogue junk that matches no query token
    // (verified reference matches always stay — they are the real song).
    .filter((t) => queryCoverage(t, rankQueries) >= 0.5 || (t.verified && queryCoverage(t, rankQueries) >= 0.34))
    .slice(0, limit + 10);
  const { official, more } = splitOfficial(tracks);
  // Artist/album shelves: registry artists only (refs count as proof).
  const shelfRecords = await verifyArtists([
    ...artists.map((a) => a.name), ...albums.map((a) => a.artist),
  ]).catch(() => new Map());
  const refArtistKeys = new Set(refs.map((r) => artistKey(r.artist)));
  const shelfOk = (name: string) =>
    refArtistKeys.has(artistKey(name)) || shelfRecords.get(artistKey(name))?.verified ||
    artistKey(name) === artistKey(q);
  const seenArtist = new Set<string>();
  const regArtists = artists.filter((a) => {
    const k = artistKey(a.name);
    // Drop credit-string / publishing junk ("Taylor Swift, Max Martin…",
    // "UNIVERSAL MUSIC CORP. OBO…", "Swift, Taylor") and duplicates.
    if (!k || seenArtist.has(k) || a.name.includes(';') || a.name.includes(',')
      || /\b(corp|publishing|obo|music group)\b/i.test(a.name)) return false;
    if (!shelfOk(a.name)) return false;
    seenArtist.add(k); return true;
  });
  const regAlbums = albums.filter((a) => shelfOk(a.artist));
  const { suggestions, correctedQuery } = buildSuggestions(q, refs, regArtists, tracks);
  // Official artwork everywhere: iTunes 1000px, Deezer fallback, no YT thumbs.
  const artTracks = await enrichArtwork(tracks);
  const byId = new Map(artTracks.map((t) => [t.id, t]));
  const artOfficial = official.map((t) => byId.get(t.id) || t);
  const artMore = more.map((t) => byId.get(t.id) || t);
  const [artAlbums, artArtists] = await Promise.all([
    enrichAlbumArtwork(regAlbums), enrichArtistArtwork(regArtists),
  ]);

  const status = (r: PromiseSettledResult<unknown[]>) =>
    r.status === 'rejected' ? ('failed' as const) : r.value.length ? ('ok' as const) : ('empty' as const);
  return {
    query: q,
    tracks: artTracks,
    official: artOfficial,
    more: artMore,
    albums: artAlbums,
    artists: artArtists,
    playlists: playlists.map((pl) => ({ ...pl, cover: stripYouTubeThumb(pl.cover) })),
    topResult: pickTopResult(q, artTracks, artArtists),
    suggestions,
    correctedQuery,
    refs,
    sources: {
      saavn: status(saavnR),
      audius: status(audiusR),
      itunes: status(itunesR),
      deezer: status(deezerR),
    },
  };
}

/**
 * Lightweight autocomplete for the search box (no playable-track fetch):
 * reference titles/artists + spelling correction. Debounce in the UI.
 */
export async function searchSuggestions(query: string): Promise<string[]> {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const latin = queryVariants(q)[1];
  const [itunes, deezer, artists] = await Promise.all([
    searchItunesRefs(q, 8).catch(() => [] as RefTrack[]),
    searchDeezerRefs(latin || q, 8).catch(() => [] as RefTrack[]),
    searchArtists(latin || q, 5).catch(() => [] as Artist[]),
  ]);
  return buildSuggestions(q, [...itunes, ...deezer], artists, []).suggestions;
}
