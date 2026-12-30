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
import { searchAlbums, searchArtists, searchSongs, searchPlaylists, dedupe, mapSong, creditIncludes, creditNames, resolveArtistByName, discoverArtistSongs, type PlaylistHit } from './saavn';
import { searchAudius } from './audius';
import { rankTracks, splitOfficial, queryCoverage, type RankedTrack } from './rank';
import { keepOriginals, nonOriginalReason } from './originals';
import { filterToRegistry, verifyArtists, artistKey, fetchOfficialArtist } from './registry';
import { enrichArtwork, enrichAlbumArtwork, enrichArtistArtwork, officialRefCover, stripYouTubeThumb } from './artwork';
import { listenbrainzTopRecordings } from './listenbrainz';
import type { EnrichedTrack } from './filters';
import { fetchWithTimeout } from './timeout';
import type { YtSearchResult } from './ytmusic';
// YTM search source loads on first search, not on app open.
const searchYtMusic = (q: string, kind: 'all') =>
  import('./ytmusic').then((m) => m.searchYtMusic(q, kind));
import { isLowDataActive } from './lowdata';
import {
  cleanArtistName,
  coreTitle,
  hasArabic,
  norm,
  primaryArtist,
  queryVariants,
  stringSimilarity,
  tokens,
  fuzzyCoverage,
  tokenSimilarity,
  transliterateArabic,
  canonicalTrackKey,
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
  source: 'itunes' | 'deezer' | 'musicbrainz' | 'listenbrainz';
}

/** What the user most likely means, inferred from reference catalogues. */
export interface SearchIntent {
  kind: 'artist' | 'song' | 'artist-song' | 'generic';
  artist?: string;
  title?: string;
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
  intent: SearchIntent;
  /** Per-source outcome, so the UI can be honest about partial results.
   *  `empty` means the source ANSWERED with nothing; `failed` means it
   *  never answered — the two must never be conflated into "no results". */
  sources: Record<'saavn' | 'audius' | 'itunes' | 'deezer' | 'musicbrainz' | 'ytmusic', 'ok' | 'empty' | 'failed'>;
  /** True when any source failed or the bundled offline catalogue was
   *  used: results (or their absence) are partial, not definitive. */
  degraded: boolean;
  /** True only when every playable+reference source answered and the
   *  result set is genuinely empty. This is the ONLY state that may be
   *  presented as "No Results". */
  confirmedEmpty: boolean;
}

/* eslint-disable @typescript-eslint/no-explicit-any */

async function fetchJson(url: string, ms = 4000): Promise<any> {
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
function deezerJsonp(url: string, ms = 4000): Promise<any> {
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

/** MusicBrainz recording search: open encyclopedia, strong on classical/
 *  jazz/rare repertoire iTunes+Deezer miss. Rate-limited, fails soft. */
export async function searchMusicBrainzRefs(query: string, limit = 10): Promise<RefTrack[]> {
  const url = 'https://musicbrainz.org/ws/2/recording/?' + new URLSearchParams({
    query: query.replace(/"/g, ''), fmt: 'json', limit: String(limit),
  });
  const json = await fetchJson(url, 4500);
  return (json.recordings || [])
    .filter((r: any) => r.title && r['artist-credit']?.[0]?.name && (r.score ?? 0) >= 70)
    .map((r: any, i: number): RefTrack => ({
      title: r.title,
      artist: r['artist-credit'].map((c: any) => c.name).join(' '),
      album: r.releases?.[0]?.title || undefined,
      cover: '',
      duration: r.length ? Math.round(r.length / 1000) : 0,
      explicit: 'unknown',
      rank: 500_000 - i * 10_000,
      source: 'musicbrainz',
    }));
}

/** Race a promise against a deadline; on timeout use the fallback so a
 *  slow enrichment stage can never hold results hostage (the old search
 *  took 10-27s because registry+artwork ran unbounded after sources). */
export function withDeadline<T>(p: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([
    p.catch(() => fallback),
    new Promise<T>((res) => setTimeout(() => res(fallback), ms)),
  ]);
}

/**
 * Infer intent from reference rows: "adele hello" / "hello adele" both
 * mean artist=Adele title=Hello (top refs agree); "adele" means artist;
 * "believer" means song. Intent drives ranking boosts and junk removal:
 * same-title covers by other artists sink when the artist is known.
 */
export function parseIntent(query: string, refs: RefTrack[]): SearchIntent {
  const variants = queryVariants(query);
  const qTokens = new Set(variants.flatMap((v) => tokens(v)));
  const hit = (w: string) => [...qTokens].some((x) => x === w || tokenSimilarity(x, w) >= 0.8);
  if (!refs.length || !qTokens.size) return { kind: 'generic' };
  // Vote: artist/title pairs whose tokens the query actually covers.
  const votes = new Map<string, { artist: string; title: string; score: number }>();
  refs.slice(0, 16).forEach((ref, i) => {
    const aTok = tokens(primaryArtist(ref.artist));
    const tTok = tokens(coreTitle(ref.title));
    const aHit = aTok.filter(hit).length;
    const tHit = tTok.filter(hit).length;
    if (!aHit && !tHit) return;
    const key = `${norm(primaryArtist(ref.artist))}|${coreTitle(ref.title)}`;
    const cur = votes.get(key) || { artist: ref.artist, title: ref.title, score: 0 };
    // Max, not sum: duplicate rows (Hello—Lionel Richie x2) must not
    // outvote the exact artist+title pair; agreement adds only a nudge.
    const s = (aHit / Math.max(1, aTok.length)) * 2 + (tHit / Math.max(1, tTok.length)) * 2
      + Math.max(0, 0.6 - i * 0.05);
    cur.score = Math.max(cur.score, s) + (cur.score ? 0.2 : 0);
    votes.set(key, cur);
  });
  const best = [...votes.values()].sort((a, b) => b.score - a.score)[0];
  if (!best) return { kind: 'generic' };
  const aTok = tokens(primaryArtist(best.artist));
  const tTok = tokens(coreTitle(best.title));
  const aCover = aTok.filter(hit).length / Math.max(1, aTok.length);
  const tCover = tTok.filter(hit).length / Math.max(1, tTok.length);
  const extra = Math.min(...variants.map((v) => tokens(v)
    .filter((w) => ![...aTok, ...tTok].some((x) => x === w || tokenSimilarity(x, w) >= 0.8)).length));
  if (aCover >= 0.99 && tCover >= 0.99 && extra === 0)
    return { kind: 'artist-song', artist: best.artist, title: best.title };
  if (aCover >= 0.99 && extra === 0) return { kind: 'artist', artist: best.artist };
  if (tCover >= 0.99 && extra === 0) return { kind: 'song', title: best.title, artist: best.artist };
  if (aCover >= 0.5 && tCover >= 0.5) return { kind: 'artist-song', artist: best.artist, title: best.title };
  return { kind: 'generic' };
}

/** How well a playable track matches a reference row, 0..1-ish. */
export function refMatchScore(t: Track, ref: RefTrack): number {
  const titleSim = stringSimilarity(coreTitle(t.title), coreTitle(ref.title));
  // Credit-aware: "Bande organisée" is credited Kofs, Soso Maness, …,
  // JUL, … on Saavn but Jul/13 Organisé in reference catalogues.
  // Primary-only comparison scored the real recording 0 and left only
  // covers to verify. Best credit-vs-credit similarity wins.
  const creditSim = (a: string, b: string) => {
    // Short names prefix-match strangers ("Jul" vs "JULIINE SUMAN"
    // scored 0.92 and verified a wrong song): exact or nothing.
    if (Math.min(norm(a).length, norm(b).length) <= 3)
      return norm(a) === norm(b) ? 1 : 0;
    return stringSimilarity(a, b);
  };
  const artistSim = Math.max(
    creditSim(primaryArtist(t.artist), primaryArtist(ref.artist)),
    ...creditNames(t.artist).flatMap((a) =>
      creditNames(ref.artist).map((b) => creditSim(a, b))),
    0,
  );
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
    (t.verified ? 4 : 0) + (t.source === 'saavn' ? 3 : t.source === 'ytmusic' ? 1 : 0) // direct-stream identity wins; YT id is fallback only
    + Math.min(1, (t.playCount || 0) / 1e7);
  // Whichever row wins, keep every playback route the duplicate had:
  // YTM videoId (tried first) AND Saavn streams / Audius URL (the
  // fallback ladder when YTM is bot-blocked).
  const mergeRoutes = (win: EnrichedTrack, lose: EnrichedTrack): EnrichedTrack => ({
    ...win,
    ytVideoId: win.ytVideoId || lose.ytVideoId,
    ytArtistId: win.ytArtistId || lose.ytArtistId,
    ytAlbumId: win.ytAlbumId || lose.ytAlbumId,
    streams: win.streams || lose.streams,
    streamUrl: win.streamUrl || lose.streamUrl,
    cover: win.cover || lose.cover,
    album: win.album || lose.album,
    duration: win.duration || lose.duration,
  });
  for (const t of tracks) {
    const live = (x: EnrichedTrack) => /\blive\b/i.test(x.title);
    const dup = kept.findIndex(
      (k) =>
        canonicalTrackKey(k.title, k.artist) === canonicalTrackKey(t.title, t.artist) &&
        live(k) === live(t) &&
        // Same recording re-uploaded with drifted duration (Believer x2
        // in top-3 was the visible bug); >20s apart = different version.
        Math.abs(k.duration - t.duration) <= 20,
    );
    if (dup === -1) kept.push(t);
    else if (quality(t) > quality(kept[dup])) {
      kept[dup] = mergeRoutes({
        ...t,
        genre: t.genre || kept[dup].genre,
        mood: t.mood || kept[dup].mood,
        verified: t.verified || kept[dup].verified,
        verifiedBy: [...new Set([...(t.verifiedBy || []), ...(kept[dup].verifiedBy || [])])],
        explicit:
          normalizeExplicitState(t.explicit) === 'unknown'
            ? normalizeExplicitState(kept[dup].explicit)
            : normalizeExplicitState(t.explicit),
      }, kept[dup]);
    } else {
      kept[dup] = mergeRoutes({
        ...kept[dup],
        genre: kept[dup].genre || t.genre,
        mood: kept[dup].mood || t.mood,
        verified: kept[dup].verified || t.verified,
        verifiedBy: [...new Set([...(kept[dup].verifiedBy || []), ...(t.verifiedBy || [])])],
        explicit:
          normalizeExplicitState(kept[dup].explicit) === 'unknown'
            ? normalizeExplicitState(t.explicit)
            : normalizeExplicitState(kept[dup].explicit),
      }, t);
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
    intent: { kind: 'generic' },
    sources: { saavn: 'empty', audius: 'empty', itunes: 'empty', deezer: 'empty', musicbrainz: 'empty', ytmusic: 'empty' },
    degraded: false,
    confirmedEmpty: false,
  };
  if (!q) return empty;
  const cacheKey = `${norm(q)}|${(opts.boostArtists || []).join(',')}`;
  const hitCache = searchCache.get(cacheKey);
  if (hitCache && Date.now() - hitCache.at < 5 * 60_000) return hitCache.result;

  const settled = await Promise.allSettled([
    // Saavn catalogue is Latin-spelled for Arabic artists: query both forms.
    Promise.allSettled([q, ...latinVariants].map((v) => searchSongs(v, limit)))
      .then((rs) => {
        const lists = rs.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
        // Every variant failed = source failed; some answered (even
        // empty) = source answered. Throwing only in the first case
        // keeps `sources.saavn` honest.
        if (!lists.length && rs.some((r) => r.status === 'rejected'))
          throw new Error('saavn-unreachable');
        return dedupe(lists.flat());
      }),
    withDeadline(searchAudius(latin || q, 10), 1500, [] as EnrichedTrack[]),
    // iTunes understands Arabic natively; Deezer prefers Latin.
    searchItunesRefs(q, 20),
    searchDeezerRefs(latin || q, 20),
    Promise.resolve([] as RefTrack[]), // MusicBrainz 403/rate-limited: off critical path
    opts.shelves === false ? Promise.resolve([] as Album[]) : searchAlbums(latin || q, 12),
    opts.shelves === false ? Promise.resolve([] as Artist[]) : searchArtists(latin || q, 30),
    opts.shelves === false ? Promise.resolve([] as PlaylistHit[]) : searchPlaylists(latin || q, 12),
    // YouTube Music (LastWave-inspired engine): official catalogue
    // rows merged with Saavn/Audius. Bot-blocked from datacenter IPs
    // most of the time — the client cooldown then makes this a no-op
    // and search is exactly as before. Skipped in low-data mode.
    isLowDataActive()
      ? Promise.resolve({ tracks: [], artists: [], albums: [] } as YtSearchResult)
      : withDeadline(searchYtMusic(q, 'all'), 4000,
          { tracks: [], artists: [], albums: [] } as YtSearchResult),
  ]);
  const [saavnR, audiusR, itunesR, deezerR, mbR, albumsR, artistsR, playlistsR, ytmR] = settled;
  const value = <T,>(r: PromiseSettledResult<T>, fallback: T): T =>
    r.status === 'fulfilled' ? r.value : fallback;

  const saavn = value(saavnR, [] as Track[]);
  const audius = value(audiusR, [] as EnrichedTrack[]);
  const ytm = value(ytmR, { tracks: [], artists: [], albums: [] } as YtSearchResult);
  // Interleave sources so top refs carry cross-catalogue agreement.
  const refLists = [value(itunesR, [] as RefTrack[]), value(deezerR, [] as RefTrack[]),
    value(mbR, [] as RefTrack[])];
  let refs: RefTrack[] = [];
  for (let i = 0; i < Math.max(...refLists.map((l) => l.length), 0); i++)
    for (const l of refLists) if (l[i]) refs.push(l[i]);
  const intent = parseIntent(q, refs);
  // Artist intent: ListenBrainz most-listened recordings join the refs
  // (real-listener popularity) — bounded, fails soft.
  if (intent.kind === 'artist' && intent.artist) {
    const lb = await withDeadline(listenbrainzTopRecordings(intent.artist, 15), 1200, []);
    if (lb.length) refs = [...refs, ...lb.map((r, i): RefTrack => ({
      title: r.title, artist: r.artist, cover: '', duration: 0,
      explicit: 'unknown', rank: 800_000 - i * 10_000, source: 'listenbrainz',
    }))];
  }
  const albums = [...value(albumsR, [] as Album[]),
    ...ytm.albums.filter((a) => !value(albumsR, [] as Album[])
      .some((x) => coreTitle(x.name) === coreTitle(a.name)
        && norm(primaryArtist(x.artist)) === norm(primaryArtist(a.artist))))]
    .filter((a) => {
    if (nonOriginalReason({ title: a.name, artist: a.artist }, q)) return false;
    // Exact-token coverage, not prefix similarity: "Julie — Rajesh
    // Roshan" prefix-matched the query "Tchikita Jul" and shelved.
    const albumTokens = new Set(tokens(`${a.name} ${a.artist}`));
    const covered = Math.max(...variants.map((v) => {
      const qt = tokens(v);
      return qt.length ? qt.filter((w) => albumTokens.has(w)).length / qt.length : 0;
    }), 0);
    return covered >= 0.5
      || Math.max(...variants.map((v) => stringSimilarity(`${a.name} ${a.artist}`, v)), 0) >= 0.85;
  });
  const artists = sortArtistsByFame(
    [...value(artistsR, [] as Artist[]),
      ...ytm.artists.filter((a) => !value(artistsR, [] as Artist[])
        .some((x) => norm(x.name) === norm(a.name)))]
      .filter((a) => !nonOriginalReason({ title: '', artist: a.name }, q)).filter((a) =>
      // Short queries prefix-match half the catalogue ("JUL" ->
      // Julian/Julia/Julius at similarity 0.92): only exact names or
      // reference-catalogue artists may shelf for them.
      (norm(q).length > 3 &&
        Math.max(...variants.map((v) => stringSimilarity(a.name, v)), 0) >= 0.8) ||
      norm(a.name) === norm(q) ||
      refs.some((r) => norm(primaryArtist(r.artist)) === norm(primaryArtist(a.name)))),
    q, refs);
  const playlists = value(playlistsR, [] as PlaylistHit[])
    .filter((pl) => Math.max(...variants.map((v) => stringSimilarity(pl.name, v)), 0) >= 0.4)
    .sort((a, b) => (b.songCount || 0) - (a.songCount || 0));

  let playable: EnrichedTrack[] = keepOriginals(dedupeAcrossSources([...saavn, ...audius, ...ytm.tracks]), q);
  playable = verifyAgainstRefs(playable, refs);

  // Discovery: top reference recordings with no playable match yet — ask
  // Saavn by exact "title artist" and accept only a verified-grade match.
  // This is what surfaces e.g. Amr Diab's Qusad Einy; cover-only titles
  // (Tamally Maak on Saavn) are honestly dropped, never faked.
  let starvedRescue: EnrichedTrack[] = [];
  if (opts.discover !== false && refs.length) {
    const seenRef = new Set<string>();
    // Artist intent with nothing playable by that artist yet (JUL:
    // Saavn search for his name is prefix junk and his solo catalogue
    // is mostly absent, but collabs exist): scan deeper into the
    // reference list instead of giving up after 3 titles.
    const intentArtist = intent.artist;
    const starved = !!intentArtist
      && !playable.some((t) => creditIncludes(t.artist, intentArtist));
    const missingPool = refs.filter((ref) => {
      const k = canonicalTrackKey(ref.title, ref.artist);
      if (seenRef.has(k)) return false;
      seenRef.add(k);
      return !playable.some((t) => refMatchScore(t, ref) >= 0.82);
    });
    // Starved artist intent: only that artist's own reference rows are
    // worth discovery requests — not same-name songs by strangers
    // ("JUL" by Martin Kohlstedt) that happen to share the query.
    const missing = (starved && intentArtist
      ? missingPool.filter((ref) => creditIncludes(ref.artist, intentArtist))
      : missingPool
    ).slice(0, starved ? 12 : 3);
    if (missing.length) {
      const found: (EnrichedTrack | null)[] = new Array(missing.length).fill(null);
      let nextRef = 0;
      await withDeadline(Promise.all(Array.from({ length: Math.min(4, missing.length) }, async () => {
        while (nextRef < missing.length) {
          const i = nextRef++;
          const ref = missing[i];
          let hits = await searchSongs(`${ref.title} ${ref.artist}`, 8).catch(
            () => [] as Track[],
          );
          let verified = verifyAgainstRefs(hits, [ref]).filter((t) => t.verified);
          if (!verified.length) {
            // Title alone: a short artist name poisons Saavn's prefix
            // search ("Tchikita Jul" -> 115k Julie/July rows). The
            // bare title + reference verification finds the original
            // collab and still rejects same-title covers.
            hits = await searchSongs(ref.title, 10).catch(() => [] as Track[]);
            verified = verifyAgainstRefs(hits, [ref]).filter((t) => t.verified);
          }
          found[i] = verified[0] || null;
        }
      })), 4000, []); // partial discovery ships; search never waits on every ref
      const extra = found.filter((t): t is EnrichedTrack => !!t);
      if (extra.length) {
        playable = verifyAgainstRefs(dedupeAcrossSources([...playable, ...extra]), refs);
      }
    }
    if (starved && intentArtist
        && !playable.some((t) => creditIncludes(t.artist, intentArtist))) {
      // Reference search rows still miss collabs credited to others
      // (Bande organisée is a 13 Organisé row, not a Jul search row).
      // The artist's official most-listened list knows them; discover
      // playable credited originals from it, as the artist page does.
      const official = await withDeadline(fetchOfficialArtist(intentArtist), 2500, null);
      if (official?.topTracks.length) {
        const discovered = await withDeadline(
          discoverArtistSongs(intentArtist, official.topTracks), 4000, [] as Track[]);
        if (discovered.length) {
          starvedRescue = verifyAgainstRefs(discovered as EnrichedTrack[], refs);
          playable = verifyAgainstRefs(
            dedupeAcrossSources([...playable, ...starvedRescue]), refs);
        }
      }
    }
    // Intent song has no playable original (Adele "Hello" on Saavn is
    // covers only): bring the artist's real playable top songs instead
    // of topping results with same-title junk by strangers.
    if (intent.kind === 'artist-song' && intent.artist && intent.title &&
        !playable.some((t) => t.verified && coreTitle(t.title) === coreTitle(intent.title!)
          && primaryArtist(t.artist) === primaryArtist(intent.artist!))) {
      const own = await withDeadline(searchSongs(intent.artist, 15), 2500, [] as Track[]);
      const ownVerified = verifyAgainstRefs(keepOriginals(own, q), refs)
        .filter((t) => primaryArtist(t.artist) === primaryArtist(intent.artist!));
      if (ownVerified.length)
        playable = verifyAgainstRefs(dedupeAcrossSources([...playable, ...ownVerified]), refs);
    }
  }

  // Verified Artist Registry: unknown-artist (AI flood) tracks are dropped
  // from search default; only reference-verified recordings, registry
  // artists with a real discography title, or the exact artist the user
  // typed survive. When refs identify the intended artist, same-title
  // junk by other artists must be a verified recording to stay.
  // Registry is a filter, not a gatekeeper for latency: 4s deadline,
  // then keep reference-verified + ref-artist rows (still no AI flood).
  const shelfPromise = withDeadline(verifyArtists([
    ...artists.map((a) => a.name), ...albums.map((a) => a.artist),
  ]), 2500, new Map());
  playable = await withDeadline(
    filterToRegistry(playable.slice(0, 60), { query: q, explicitArtistQuery: true }),
    1800,
    playable.filter((t) => (t.verified && (t.verifiedBy || []).length) || refs.some((r) => artistKey(r.artist) === artistKey(t.artist))),
  );
  // Registry judges the primary artist and can drop a rescued collab
  // (Kofs first, JUL credited): official top title + exact credit
  // already proved it, so it stays.
  if (starvedRescue.length) {
    const kept = new Set(playable.map((t) => t.id));
    playable = [...playable, ...starvedRescue.filter((t) => !kept.has(t.id))];
  }
  if (refs.length) {
    const refArtists = new Set(refs.map((r) => artistKey(r.artist)));
    const qKey = artistKey(q);
    const rescueIds = new Set(starvedRescue.map((t) => t.id));
    playable = playable.filter((t) => rescueIds.has(t.id) ||
      (t.verified && (t.verifiedBy || []).length) || refArtists.has(artistKey(t.artist)) || artistKey(t.artist) === qKey ||
      !refs.some((r) => artistKey(r.artist) === qKey));
  }

  // Offline / all-instances-down: search the bundled catalogue instead of
  // showing a dead "Search failed" (glitch hunt 2026-12-28).
  let usedFallback = false;
  if (!playable.length && typeof fetch !== 'undefined') {
    try {
      const f = await (await fetchWithTimeout('/data/fallback.json', {}, 8_000)).json();
      const rows = dedupe(((f.chart || []).map(mapSong).filter(Boolean) as Track[]));
      playable = rows.filter((t) => queryCoverage(t, variants) >= 0.34) as EnrichedTrack[];
      usedFallback = playable.length > 0;
    } catch { /* keep empty */ }
  }
  const verifiedArtists = refs.map((r) => r.artist);
  // Rank against the typo correction too, so "beliver" ranks the real
  // "Believer" as an exact match instead of an obscure exact-typo title.
  const pre = buildSuggestions(q, refs, artists, []);
  const rankQueries = [...variants, ...(pre.correctedQuery ? [pre.correctedQuery] : [])];
  const intentBoost = (t: RankedTrack): RankedTrack => {
    let s = t.score;
    const aMatch = intent.artist && creditIncludes(t.artist, intent.artist);
    const tCore = coreTitle(t.title);
    const tMatch = intent.title && (tCore === coreTitle(intent.title)
      || norm(transliterateArabic(t.title)) === norm(intent.title)
      || tCore === norm(transliterateArabic(intent.title)));
    if (aMatch && tMatch) s += 90;
    else if (aMatch) s += 75;
    else if (intent.kind === 'artist') s -= 60; // artist search: others' songs sink
    else if (tMatch && intent.artist) s -= 70; // same title, wrong artist = cover junk
    else if (tMatch) s += 30;
    return { ...t, score: s };
  };
  const tracks = rankTracks(
    playable,
    q,
    verifiedArtists,
    pre.correctedQuery ? [pre.correctedQuery] : [],
    opts.boostArtists || [],
  )
    .map(intentBoost)
    .sort((a, b) => b.score - a.score || (b.playCount ?? 0) - (a.playCount ?? 0))
    // Relevance threshold: drop catalogue junk that matches no query token
    // (verified reference matches always stay — they are the real song).
    .filter((t) => queryCoverage(t, rankQueries) >= 0.5 || (t.verified && queryCoverage(t, rankQueries) >= 0.34)
      || (intent.artist !== undefined && creditIncludes(t.artist, intent.artist)))
    .slice(0, limit + 10);
  const { official, more } = splitOfficial(tracks);
  // Artist/album shelves: registry artists only (refs count as proof).
  const shelfRecords = await shelfPromise;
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
  // Intent artist must appear as a shelf/top result even when Saavn's
  // artist search returns junk ("Hello I'm Adele" for "adele hello").
  if (intent.artist && !regArtists.some((a) => artistKey(a.name) === artistKey(intent.artist!))) {
    const refCover = refs.find((r) => artistKey(r.artist) === artistKey(intent.artist!) && r.cover)?.cover || '';
    // Resolve the real catalogue row (deep exact-name search) so the
    // card opens the real artist page. Only when Saavn truly has no
    // row does a `ref:` id ship — and getArtist builds a real page
    // from the official discography for those, never a blank one.
    const resolved = await withDeadline(resolveArtistByName(intent.artist), 2000, null);
    regArtists.unshift(resolved
      ? { ...resolved, name: intent.artist, cover: resolved.cover || refCover }
      : { id: `ref:${encodeURIComponent(intent.artist)}`, name: intent.artist, cover: refCover });
  }
  const { suggestions, correctedQuery } = buildSuggestions(q, refs, regArtists, tracks);
  // Official artwork: enrich only rows lacking an official cover, top
  // slice, with a deadline — artwork must never delay results by 10s.
  const needArt = tracks.filter((t) => !t.cover || /ytimg|youtube\.com\/vi/.test(t.cover)).slice(0, 15);
  const enriched = needArt.length
    ? await withDeadline(enrichArtwork(needArt), 900, needArt)
    : [];
  const byId = new Map(enriched.map((t) => [t.id, t]));
  const artTracks = tracks.map((t) => byId.get(t.id) || t);
  const artOfficial = official.map((t) => byId.get(t.id) || t);
  const artMore = more.map((t) => byId.get(t.id) || t);
  const [artAlbums, enrichedArtists] = await Promise.all([
    withDeadline(enrichAlbumArtwork(regAlbums), 700, regAlbums),
    withDeadline(enrichArtistArtwork(regArtists), 700, regArtists),
  ]);
  // No official portrait (e.g. RFK): the artist's own song cover beats a
  // giant empty microphone placeholder.
  const artArtists = enrichedArtists.map((a) => a.cover ? a : {
    ...a, name: cleanArtistName(a.name),
    cover: artTracks.find((t) => t.cover && primaryArtist(t.artist) === primaryArtist(a.name))?.cover || '',
  });

  const status = (r: PromiseSettledResult<unknown[]>) =>
    r.status === 'rejected' ? ('failed' as const) : r.value.length ? ('ok' as const) : ('empty' as const);
  const result: SearchResult = {
    query: q,
    tracks: artTracks,
    official: artOfficial,
    more: artMore,
    albums: artAlbums,
    artists: artArtists,
    playlists: playlists.map((pl) => ({ ...pl, cover: stripYouTubeThumb(pl.cover) })),
    // Artist intent with an exact artist row: the artist is the top
    // result even if a same-name song by someone else scored higher.
    topResult: intent.kind === 'artist' && intent.artist
      && artArtists.some((a) => norm(a.name) === norm(intent.artist!))
      ? { kind: 'artist' as const, artist: artArtists.find((a) => norm(a.name) === norm(intent.artist!))! }
      : pickTopResult(q, artTracks, artArtists),
    suggestions,
    correctedQuery,
    refs,
    intent,
    sources: {
      ytmusic: ytm.tracks.length || ytm.artists.length || ytm.albums.length ? 'ok' : 'empty',
      saavn: status(saavnR),
      audius: status(audiusR),
      itunes: status(itunesR),
      deezer: status(deezerR),
      musicbrainz: status(mbR),
    },
    degraded: usedFallback || [saavnR, audiusR, itunesR, deezerR, mbR]
      .some((r) => r.status === 'rejected'),
    confirmedEmpty: false,
  };
  result.confirmedEmpty = !result.degraded
    && !result.tracks.length && !result.albums.length
    && !result.artists.length && !result.playlists.length;
  // Never cache a degraded/partial answer: a source that was down
  // must be retried on the next search, not frozen for 5 minutes.
  if (result.tracks.length && !result.degraded) {
    searchCache.set(cacheKey, { at: Date.now(), result });
    while (searchCache.size > 60) searchCache.delete(searchCache.keys().next().value as string);
  }
  return result;
}

const searchCache = new Map<string, { at: number; result: SearchResult }>();

/**
 * Lightweight autocomplete for the search box (no playable-track fetch):
 * reference titles/artists + spelling correction. Debounce in the UI.
 */
export async function searchSuggestions(query: string): Promise<string[]> {
  const q = (query || '').trim();
  if (q.length < 2) return [];
  const latin = queryVariants(q)[1];
  const [itunes, deezer, artists] = await Promise.all([
    withDeadline(searchItunesRefs(q, 8), 2500, [] as RefTrack[]),
    withDeadline(searchDeezerRefs(latin || q, 8), 2500, [] as RefTrack[]),
    withDeadline(searchArtists(latin || q, 5), 2500, [] as Artist[]),
  ]);
  return buildSuggestions(q, [...itunes, ...deezer], artists, []).suggestions;
}
