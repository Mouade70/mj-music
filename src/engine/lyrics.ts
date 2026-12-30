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

export interface LyricWord {
  text: string;
  start: number; // seconds
  end: number;   // seconds
  /** True when the timing came from Enhanced LRC tags, false when estimated. */
  exact: boolean;
  /** Background/ad-lib vocal (parenthesised or [bg:] in the source). */
  background?: boolean;
}

export interface LyricLine {
  time: number; // seconds, -1 = unsynced plain line
  end?: number; // seconds, when known/estimated
  text: string;
  words?: LyricWord[];
  /** lead = main vocal, background = ad-lib/backing, duet = second voice. */
  vocal?: 'lead' | 'background' | 'duet';
  /** True when timing was snapped to the audio by the align engine. */
  aligned?: boolean;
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
export const LYRICS_MAX_LINES = 600;
export const LYRICS_MAX_CHARS = 200_000;
export const LYRICS_MAX_WORDS_PER_LINE = 80;
const LYRICS_MAX_PERSISTED = 40;
const LYRICS_MAX_PERSISTED_CHARS = 900_000;
// Each entry carries lines+word timings; 150 of them is tens of MB on
// a phone. 60 is plenty for a listening session.
const cache = new LruCache<string, LyricsResult | null>({
  maxEntries: 60,
  ttlMs: 24 * 60 * 60_000,
});
// Persist across reloads (bounded, idle-written): lyrics for a song
// never change, so refetching them every cold start was pure waste.
// Positive results keep 14 days, negatives 1 day (LRCLIB may add them).
const LYR_LS = 'mj-lyrics-v1';
let lyrLoaded = false; let lyrSaveTimer: ReturnType<typeof setTimeout> | null = null;
function loadLyricsCache(): void {
  if (lyrLoaded) return; lyrLoaded = true;
  try {
    const raw = JSON.parse(localStorage.getItem(LYR_LS) || '{}') as Record<string, { at: number; v: LyricsResult | null }>;
    const now = Date.now();
    for (const [k, e] of Object.entries(raw)) {
      const ttl = e?.v ? 14 * 24 * 3600_000 : 24 * 3600_000;
      if (e && now - e.at < ttl && (!e.v || (Array.isArray(e.v.lines) && e.v.lines.length <= LYRICS_MAX_LINES)))
        cache.set(k, e.v);
    }
  } catch { /* miss */ }
}
function saveLyricsCache(key: string, value: LyricsResult | null): void {
  if (typeof localStorage === 'undefined') return;
  if (lyrSaveTimer) clearTimeout(lyrSaveTimer);
  lyrSaveTimer = setTimeout(() => {
    lyrSaveTimer = null;
    try {
      const raw = JSON.parse(localStorage.getItem(LYR_LS) || '{}');
      raw[key] = { at: Date.now(), v: value };
      let entries = Object.entries(raw)
        .sort((a: any, b: any) => a[1].at - b[1].at).slice(-LYRICS_MAX_PERSISTED);
      // Byte cap, not just entry cap: evict oldest until it fits.
      let json = JSON.stringify(Object.fromEntries(entries));
      while (json.length > LYRICS_MAX_PERSISTED_CHARS && entries.length > 1) {
        entries = entries.slice(1);
        json = JSON.stringify(Object.fromEntries(entries));
      }
      if (json.length <= LYRICS_MAX_PERSISTED_CHARS) localStorage.setItem(LYR_LS, json);
    } catch { /* quota: memory cache still works */ }
  }, 600);
}
const inflight = new Map<string, Promise<LyricsResult | null>>();
// Bumped by clearLyricsCache so a lookup started before the clear cannot
// repopulate the cache (or evict a newer in-flight entry) when it lands.
let generation = 0;

export function clearLyricsCache(): void {
  generation++;
  cache.clear();
  inflight.clear();
  if (lyrSaveTimer) { clearTimeout(lyrSaveTimer); lyrSaveTimer = null; }
  try { localStorage.removeItem(LYR_LS); } catch { /* ignore */ }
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
  // Auto-calibration: when the stream's duration differs from the LRCLIB
  // recording by 1-8s (trimmed intro/outro, slightly different master),
  // timestamps drift proportionally — late lines lag seconds behind.
  // Scaling by the duration ratio removes most of that drift.
  if (lines && duration > 0 && row.duration) {
    const delta = Math.abs(row.duration - duration);
    const ratio = duration / row.duration;
    if (delta >= 0.5 && delta <= 12 && ratio >= 0.94 && ratio <= 1.06) {
      for (const l of lines) {
        if (l.time >= 0) l.time *= ratio;
        if (l.end) l.end *= ratio;
        l.words?.forEach((w) => { w.start *= ratio; w.end *= ratio; });
      }
    }
  }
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
  loadLyricsCache();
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
      if (gen === generation) { cache.set(key, value); saveLyricsCache(key, value); }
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

const WORD_TAG = /<(\d+):(\d+(?:\.\d+)?)>/g;

/**
 * Estimate word timings inside one synced line: the line's span is split
 * proportionally to word length (longer words are sung longer), with a
 * small lead-in so the first word does not start exactly on the line tag.
 * Honest estimation — `exact:false` marks every estimated word.
 */
function syllableWeight(word: string): number {
  const w = word.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const clean = w.replace(/[^\p{L}\p{N}]/gu, '');
  if (!clean) return 0.35;
  // Arabic/French/English vowel groups approximate sung syllables far
  // better than character count ("beautiful" != "strengths").
  const groups = clean.match(/[aeiouyàâäéèêëîïôöùûüÿæœ]+|[\u0627\u0622\u0623\u0625\u0648\u064a\u0649]+/g)?.length ?? 0;
  let syllables = Math.max(1, groups);
  if (/e$/.test(clean) && syllables > 1 && !/(le|ee|ye)$/.test(clean)) syllables -= 0.45;
  if (/[^aeiouy]le$/.test(clean)) syllables += 0.35;
  const consonantLoad = Math.min(0.55, Math.max(0, clean.length - syllables * 3) * 0.055);
  let pause = 0;
  if (/[,;:]$/.test(word)) pause = 0.32;
  if (/[.!?…]$/.test(word)) pause = 0.55;
  if (/[—–-]$/.test(word)) pause = 0.22;
  return Math.max(0.42, syllables + consonantLoad + pause);
}

export function estimateWords(text: string, start: number, end: number): LyricWord[] {
  const tokens = text.split(/\s+/).filter(Boolean).slice(0, LYRICS_MAX_WORDS_PER_LINE);
  if (!tokens.length || end <= start) return [];
  const weights = tokens.map(syllableWeight);
  const total = weights.reduce((a, b) => a + b, 0);
  const available = end - start;
  // Typical sung rate is roughly 2.4-3.2 syllables/sec. Use the full
  // line when the next line is close; in a long gap, finish at a
  // natural rate instead of stretching words (the old fixed
  // 0.62s/word made slow lines finish early and fast lines trail).
  const natural = total / 2.75;
  const span = Math.min(available, Math.max(Math.min(available, 0.85), natural));
  let t = start;
  return tokens.map((w, i) => {
    const rawDur = (weights[i] / total) * span;
    const remainingWords = tokens.length - i - 1;
    const latestEnd = start + span - remainingWords * 0.09;
    const dur = Math.min(Math.max(0.09, rawDur), Math.max(0.09, latestEnd - t));
    const word: LyricWord = {
      text: w, start: t,
      end: i === tokens.length - 1 ? start + span : t + dur,
      exact: false, background: /^\(.*\)$/.test(w) || undefined,
    };
    t = word.end;
    return word;
  });
}

/** Attach end times + word timings to synced lines (exact tags win). */
function finishLines(lines: LyricLine[]): LyricLine[] {
  const synced = lines.filter((l) => l.time >= 0).sort((a, b) => a.time - b.time);
  synced.forEach((line, i) => {
    const next = synced[i + 1]?.time;
    // A line rarely sings past ~6s; cap the span so a long instrumental
    // gap does not stretch the last words across it.
    line.end = next != null ? Math.min(next, line.time + 8) : line.time + 5;
    if (line.end <= line.time) line.end = line.time + 0.5;
    if (!line.words?.length && line.text) {
      line.words = estimateWords(line.text, line.time, line.end);
    } else if (line.words?.length) {
      // Exact word starts: each word ends where the next begins.
      line.words.forEach((w, j) => {
        const nextStart = line.words![j + 1]?.start;
        // Duplicate/zero-length exact tags caused divide-by-tiny glitches.
        w.end = Math.max(w.start + 0.12,
          nextStart != null && nextStart > w.start ? nextStart : Math.max(line.end!, w.start + 0.3));
      });
    }
  });
  return synced;
}

/**
 * Parse LRC (synced) or plain lyrics. Handles multi-timestamp lines,
 * metadata tags, Enhanced LRC word-sync tags "<00:01.00>word" (kept as
 * exact word timings), [bg:] background-vocal lines, and timestamps
 * embedded in plain text. Returns null for empty/instrumental placeholders.
 */
export function parseLyrics(raw?: string | null): LyricLine[] | null {
  if (!raw?.trim()) return null;
  if (raw.length > LYRICS_MAX_CHARS) raw = raw.slice(0, LYRICS_MAX_CHARS);
  const lines: LyricLine[] = [];
  let offsetMs = 0;
  for (const rawLine of raw.split('\n')) {
    if (lines.length >= LYRICS_MAX_LINES) break;
    const off = rawLine.trim().match(/^\[offset:\s*([+-]?\d+)\]/i);
    if (off) { offsetMs = Number(off[1]); continue; }
    let line = rawLine.trimEnd();
    let vocal: LyricLine['vocal'] = 'lead';
    const bg = line.match(/^\s*\[bg:\s*(.*?)\]\s*$/i);
    if (bg) { vocal = 'background'; line = bg[1]; }
    const stamps = [...line.matchAll(/\[(\d+):(\d+(?:\.\d+)?)\]/g)];
    if (stamps.length) {
      const body = line.replace(/\[(\d+):(\d+(?:\.\d+)?)\]/g, '').trim();
      // Enhanced LRC: <mm:ss.xx>word segments carry exact word starts.
      const wordTags = [...body.matchAll(WORD_TAG)];
      let words: LyricWord[] | undefined;
      let text = body;
      if (wordTags.length >= 2) {
        words = [];
        wordTags.forEach((m, i) => {
          const segStart = (m.index ?? 0) + m[0].length;
          const segEnd = wordTags[i + 1]?.index ?? body.length;
          const seg = body.slice(segStart, segEnd).trim();
          const start = Number(m[1]) * 60 + Number(m[2]);
          for (const w of seg.split(/\s+/).filter(Boolean).slice(0, LYRICS_MAX_WORDS_PER_LINE)) {
            words!.push({ text: w.slice(0, 80), start, end: start, exact: true,
              background: /^\(.*\)$/.test(w) || undefined });
          }
        });
        text = words.map((w) => w.text).join(' ');
        if (!words.length) words = undefined;
      } else {
        text = body.replace(WORD_TAG, '').trim();
      }
      if (/^\(.*\)$/.test(text)) vocal = 'background';
      for (const m of stamps) {
        lines.push({ time: Number(m[1]) * 60 + Number(m[2]), text, words, vocal });
      }
    } else if (/^\[(ar|ti|al|by|offset|length|re|ve):/i.test(line.trim())) {
      continue; // LRC metadata, not a lyric
    } else if (line.trim()) {
      lines.push({ time: -1, text: line.replace(WORD_TAG, '').trim(), vocal });
    }
  }
  if (!lines.some((l) => l.text)) return null;
  if (lines.some((l) => l.time >= 0)) {
    // [offset:+500] = show lyrics 500ms earlier (LRC convention); the old
    // parser silently dropped it, leaving those songs permanently late.
    if (offsetMs) for (const l of lines) {
      if (l.time >= 0) l.time = Math.max(0, l.time - offsetMs / 1000);
      l.words?.forEach((w) => { w.start = Math.max(0, w.start - offsetMs / 1000); });
    }
    const done = finishLines(lines.filter((l) => l.time >= 0));
    return done.filter((l, i, arr) => i === 0 || l.time !== arr[i - 1].time || l.text !== arr[i - 1].text);
  }
  return lines;
}

/** Perceptual lead: LRCLIB tags land on/after the vocal onset and audio
 *  output adds latency, so highlight 350ms early — words then start WITH
 *  the singing instead of trailing it. User offset adds on top. */
export const LYRICS_LEAD = 0.35;
/** Aligned lines already sit on the vocal onset: only output latency. */
export const ALIGNED_LEAD = 0.25;
export const leadFor = (lines: LyricLine[]): number =>
  lines.some((l) => l.aligned) ? ALIGNED_LEAD : LYRICS_LEAD;
/** Active line index at a playback position, with perceptual lead-in
 *  plus the user's manual sync offset (positive = lyrics earlier). */
export function lyricIndexAt(lines: LyricLine[], pos: number, userOffset = 0): number {
  const p = pos + leadFor(lines) + userOffset;
  let lo = 0, hi = lines.length - 1, idx = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1;
    if (lines[mid].time >= 0 && p >= lines[mid].time) { idx = mid; lo = mid + 1; } else hi = mid - 1; }
  return idx;
}

/** Embed playback clock. The IFrame API only lands a position sample
 *  every poll; interpolating naively from a stale anchor made words
 *  jump AHEAD after pause/buffering (anchor time kept ageing while
 *  playback was frozen, so resume predicted position+pause-length =
 *  "lyrics faster than the music"), and drift when polls disagreed.
 *  Rules: re-anchor on every fresh sample, freeze while paused or
 *  buffering, cap interpolation just past the last sample so it can
 *  never run away, and stay monotonic except on a real seek. */
export interface EmbedClock { anchorPos: number; anchorAt: number; lastSample: number; lastPos: number }
export const newEmbedClock = (pos = 0, now = 0): EmbedClock =>
  ({ anchorPos: pos, anchorAt: now, lastSample: pos, lastPos: pos });
export function tickEmbedClock(c: EmbedClock, sample: number, playing: boolean, loading: boolean, now: number): number {
  const advancing = playing && !loading;
  const predicted = c.anchorPos + (advancing ? Math.max(0, now - c.anchorAt) / 1000 : 0);
  if (sample !== c.lastSample) {
    const seek = Math.abs(sample - predicted) > 0.6;
    c.anchorPos = seek ? sample : (predicted + sample) / 2;
    c.anchorAt = now;
    c.lastSample = sample;
    if (seek) { c.lastPos = sample; return sample; }
  }
  if (!advancing) {
    // Freeze: re-anchor at the current spot so resume starts from
    // here, not from an anchor aged by the whole pause.
    c.anchorPos = Math.max(c.lastSample, Math.min(predicted, c.lastSample + 0.65));
    if (!playing) c.anchorPos = c.lastSample;
    c.anchorAt = now;
    c.lastPos = c.anchorPos;
    return c.anchorPos;
  }
  const pos = Math.min(c.anchorPos + Math.max(0, now - c.anchorAt) / 1000, c.lastSample + 0.65);
  const out = Math.max(c.lastPos, pos);
  c.lastPos = out;
  return out;
}
