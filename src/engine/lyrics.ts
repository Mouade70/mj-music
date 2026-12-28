// Synced/plain lyrics via LRCLIB (https://lrclib.net, CORS: * verified live
// 2026-12-27 — transport was never the problem; matching was).
//
// Root causes fixed vs the old implementation:
//  1. Artist cleaning only split on "," — "A & B" / "A feat. B" made LRCLIB
//     /api/get return 404 (verified live). Now the primary artist is used.
//  2. Title cleaning only stripped brackets — "Song - Single",
//     "Song - From Movie", "Song feat. X" missed the exact match.
//  3. The /api/search fallback took the FIRST synced hit with no scoring,
//     so a same-title song by another artist (or "artist = song title"
//     junk rows LRCLIB really contains) could win. Hits are now scored on
//     title + artist similarity + duration distance and rejected below a
//     threshold — honest empty beats wrong lyrics.
//  4. /api/get succeeding with both lyric fields null (instrumental /
//     placeholder rows) returned null without trying search.
//  5. No timeout, no cache, duplicate in-flight requests per track.
//  6. Parser ignored multi-timestamp lines "[00:01][00:05] text", LRCLIB
//     metadata tags "[ar:…]" and word-sync "<00:01.00>" tags, and plain
//     lyrics that embed timestamps (LRCLIB's Believer plainLyrics does).

import { cleanArtist, cleanTitle, coreTitle, norm, primaryArtist, stringSimilarity } from './text';
import { LruCache } from './cache';

export interface LyricLine {
  time: number; // seconds, -1 = unsynced plain line
  text: string;
}

export interface LyricsResult {
  lines: LyricLine[];
  /** True when lines carry real timestamps. */
  synced: boolean;
  /** What LRCLIB actually matched (for honest UI/debug display). */
  matchedTitle: string;
  matchedArtist: string;
  /** |matched duration - track duration| in seconds, when both known. */
  durationDelta?: number;
  source: 'lrclib-get' | 'lrclib-search';
  /**
   * MM008: the exact request key this result answers (see lyricsKey).
   * Callers comparing against the currently displayed track can drop a
   * result whose key no longer matches instead of showing stale lyrics.
   */
  key: string;
}

interface LrclibRow {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const BASE = 'https://lrclib.net/api';
// MM007: bounded (100 entries, 30 min TTL). Negative results are cached too.
const cache = new LruCache<string, LyricsResult | null>({
  maxEntries: 100,
  ttlMs: 30 * 60_000,
});
const inflight = new Map<string, Promise<LyricsResult | null>>();
// Bumped by clearLyricsCache so a lookup started before the clear cannot
// repopulate the cache (or evict a newer in-flight entry) when it lands.
let generation = 0;

export function clearLyricsCache(): void {
  generation++;
  cache.clear();
  inflight.clear();
}

/** Canonical request key for a lyrics lookup (MM008 stale-result guard). */
export function lyricsKey(title: string, artist: string, duration: number): string {
  return `${norm(cleanTitle(title))}|${primaryArtist(artist)}|${Math.round(duration || 0)}`;
}

async function getJson(url: string, ms = 8000): Promise<{ status: number; data: unknown }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) return { status: res.status, data: null };
    return { status: res.status, data: await res.json().catch(() => null) };
  } finally {
    clearTimeout(timer);
  }
}

function toResult(
  row: LrclibRow,
  duration: number,
  source: LyricsResult['source'],
  key: string,
): LyricsResult | null {
  if (!row || row.instrumental) return null;
  const synced = parseLyrics(row.syncedLyrics);
  const lines = synced ?? parseLyrics(row.plainLyrics);
  if (!lines?.length) return null;
  return {
    lines,
    synced: !!synced && lines.some((l) => l.time >= 0),
    matchedTitle: row.trackName || '',
    matchedArtist: row.artistName || '',
    durationDelta:
      duration > 0 && row.duration ? Math.abs(row.duration - duration) : undefined,
    source,
    key,
  };
}

/**
 * Score an LRCLIB search row against the wanted track. Duration is a
 * tolerance, not a gate: LRCLIB durations drift a few seconds from Saavn's,
 * but a 90-second-off "Perfect" is a different recording (live/extended).
 */
export function scoreLyricsRow(
  row: LrclibRow,
  title: string,
  artist: string,
  duration: number,
): number {
  if (!row?.trackName || row.instrumental) return -Infinity;
  if (!row.syncedLyrics && !row.plainLyrics) return -Infinity;
  const titleSim = Math.max(
    stringSimilarity(coreTitle(row.trackName), coreTitle(title)),
    // LRCLIB junk rows embed "Artist - Title" in trackName.
    stringSimilarity(coreTitle(row.trackName.replace(/^.*?\s[-–—]\s/, '')), coreTitle(title)),
  );
  const wantArtist = primaryArtist(artist);
  const artistSim = Math.max(
    stringSimilarity(primaryArtist(row.artistName || ''), wantArtist),
    stringSimilarity(norm(row.artistName || ''), norm(artist)),
    // …and sometimes the artist is embedded in the title instead.
    wantArtist && norm(row.trackName).includes(wantArtist) ? 0.8 : 0,
  );
  if (titleSim < 0.6 || artistSim < 0.45) return -Infinity;
  let score = titleSim * 50 + artistSim * 40;
  if (row.syncedLyrics) score += 10;
  if (duration > 0 && row.duration) {
    const d = Math.abs(row.duration - duration);
    if (d <= 2) score += 12;
    else if (d <= 5) score += 8;
    else if (d <= 10) score += 3;
    else if (d <= 20) score -= 8;
    else score -= 30; // different recording; only an exact title+artist saves it
  }
  return score;
}

async function lookup(
  title: string,
  artist: string,
  duration: number,
  key: string,
): Promise<LyricsResult | null> {
  const cleanT = cleanTitle(title);
  const cleanA = cleanArtist(artist);

  // 1) Exact endpoint. LRCLIB's own duration matching is tolerant
  //    (verified: 190–215s all matched the 204s Believer), so duration is
  //    sent when known but a miss retries without it before searching.
  const attempts: Record<string, string>[] = [];
  if (duration > 0) {
    attempts.push({ track_name: cleanT, artist_name: cleanA, duration: String(Math.round(duration)) });
  }
  attempts.push({ track_name: cleanT, artist_name: cleanA });
  for (const params of attempts) {
    const { data } = await getJson(`${BASE}/get?${new URLSearchParams(params)}`).catch(
      () => ({ status: 0, data: null }),
    );
    const hit = data ? toResult(data as LrclibRow, duration, 'lrclib-get', key) : null;
    if (hit) return hit;
  }

  // 2) Scored search fallback (synced preferred via score, plain accepted).
  const queries: Record<string, string>[] = [
    { track_name: cleanT, artist_name: cleanA },
    { q: `${cleanT} ${cleanA}` },
  ];
  let best: { row: LrclibRow; score: number } | null = null;
  for (const params of queries) {
    const { data } = await getJson(`${BASE}/search?${new URLSearchParams(params)}`).catch(
      () => ({ status: 0, data: null }),
    );
    if (!Array.isArray(data)) continue;
    for (const row of data as LrclibRow[]) {
      const score = scoreLyricsRow(row, title, artist, duration);
      if (score > (best?.score ?? -Infinity)) best = { row, score };
    }
    if (best && best.score >= 85) break; // confident enough; skip second query
  }
  // Threshold: needs strong title AND artist agreement (see scorer weights).
  if (best && best.score >= 55) return toResult(best.row, duration, 'lrclib-search', key);
  return null; // honest empty
}

/** Full lyrics lookup with match metadata. Null = genuinely not found. */
export function fetchLyricsDetailed(
  title: string,
  artist: string,
  duration: number,
): Promise<LyricsResult | null> {
  const key = lyricsKey(title, artist, duration);
  if (cache.has(key)) return Promise.resolve(cache.get(key) ?? null);
  const pending = inflight.get(key);
  if (pending) return pending;
  const gen = generation;
  let job: Promise<LyricsResult | null>;
  job = lookup(title, artist, duration, key)
    .catch(() => null)
    .then((value) => {
      // MM008: the result is stamped with `key` (see toResult), and only
      // ever cached/returned under that exact key — a caller that has
      // moved to another track can compare keys and drop it as stale.
      if (gen === generation) cache.set(key, value);
      return value;
    })
    .finally(() => {
      if (inflight.get(key) === job) inflight.delete(key);
    });
  inflight.set(key, job);
  return job;
}

/** Back-compat API used by App.tsx: lines only, null when not found. */
export async function fetchLyrics(
  title: string,
  artist: string,
  duration: number,
): Promise<LyricLine[] | null> {
  const result = await fetchLyricsDetailed(title, artist, duration);
  return result?.lines ?? null;
}

/**
 * Parse LRC (synced) or plain lyrics. Handles multi-timestamp lines,
 * metadata tags, word-sync tags, and timestamps embedded in plain text.
 * Returns null for empty/instrumental placeholders.
 */
export function parseLyrics(raw?: string | null): LyricLine[] | null {
  if (!raw?.trim()) return null;
  const lines: LyricLine[] = [];
  for (const rawLine of raw.split('\n')) {
    const line = rawLine.replace(/<\d+:\d+(?:\.\d+)?>/g, '').trimEnd(); // word-sync tags
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (stamps.length) {
      const text = line.replace(/\[(\d+):(\d+(?:\.\d+)?)\]/g, '').trim();
      for (const m of stamps) {
        lines.push({ time: Number(m[1]) * 60 + Number(m[2]), text });
      }
    } else if (/^\[(ar|ti|al|by|offset|length|re|ve):/i.test(line.trim())) {
      continue; // LRC metadata, not a lyric
    } else if (line.trim()) {
      lines.push({ time: -1, text: line.trim() });
    }
  }
  if (!lines.some((l) => l.text)) return null;
  // Synced lines in time order; unsynced keep document order.
  if (lines.some((l) => l.time >= 0)) {
    return lines
      .filter((l) => l.time >= 0)
      .sort((a, b) => a.time - b.time)
      .filter((l, i, arr) => i === 0 || l.time !== arr[i - 1].time || l.text !== arr[i - 1].text);
  }
  return lines;
}
