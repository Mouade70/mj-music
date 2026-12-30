// Audius fallback — independent catalogue, full streams, CORS-open.
// Only confident, non-gated, actually-streamable matches are returned.
//
// Fixes (2026-12-27): the old filter checked is_stream_gated but not
// is_streamable, so dead rows could surface and 403 on play (verified live:
// gated rows answer {"code":403,"error":"track not streamable"}); genre/mood
// were stuffed into `album` (kept for back-compat) but never exposed as
// metadata for filtering; no timeout.

import type { ExplicitState, Track } from '../types';
import type { EnrichedTrack } from './filters';
import { matchScore } from './saavn';
import { coreTitle, primaryArtist } from './text';

const APP = 'MJMusic';

/**
 * MM005: the Audius track payload carries no reliable explicit flag, so the
 * honest state is `unknown` (never implied clean). If a boolean
 * is_explicit/explicit field ever appears, honour it.
 */
export function audiusExplicitState(r: any): ExplicitState {
  const v = r?.is_explicit ?? r?.explicit;
  if (v === true) return 'explicit';
  if (v === false) return 'clean';
  return 'unknown';
}
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function searchAudius(query: string, limit = 12): Promise<EnrichedTrack[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  let json: any;
  try {
    const res = await fetch(
      `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=${APP}`,
      { signal: ctrl.signal },
    );
    if (!res.ok) throw new Error(`Audius HTTP ${res.status}`);
    json = await res.json();
  } finally {
    clearTimeout(timer);
  }
  return (json.data || [])
    .filter(
      (r: any) =>
        !r.is_stream_gated && r.is_streamable !== false && !r.is_delete && r.duration > 45,
    )
    .slice(0, limit)
    .map(
      (r: any): EnrichedTrack => ({
        id: `audius:${r.id}`,
        source: 'audius',
        sourceId: String(r.id),
        title: (r.title || '').trim(),
        artist: r.user?.name || 'Unknown artist',
        album: r.genre || undefined, // back-compat: UI shelves read this
        genre: r.genre || undefined,
        mood: r.mood || undefined,
        cover: r.artwork?.['480x480'] || r.artwork?.['150x150'] || '',
        duration: r.duration || 0,
        year: r.release_date ? String(r.release_date).slice(0, 4) : undefined,
        playCount: r.play_count || undefined,
        explicit: audiusExplicitState(r),
        // A verified Audius account is a weak official signal; search.ts
        // still requires an iTunes/Deezer reference for `verified`.
        verifiedBy: r.user?.is_verified ? ['audius-verified-account'] : undefined,
        streamUrl: `https://api.audius.co/v1/tracks/${r.id}/stream?app_name=${APP}`,
      }),
    );
}

export async function audiusMatch(
  title: string, artist: string, excludeUrls: ReadonlySet<string> = new Set(),
  duration = 0,
): Promise<Track | null> {
  try {
    const hits = await searchAudius(`${title} ${artist}`, 8);
    // Skip rows already tried: Audius lists streamable rows whose
    // stream endpoint 404s (verified live), and re-picking the same
    // dead row ended the playback ladder with "unavailable".
    // Strict identity: Audius is user-uploaded; a same-title cover
    // by a stranger is a wrong song, not a fallback. Exact core
    // title + exact primary artist + duration within 8s.
    const best = hits
      .filter((t) => !t.streamUrl || !excludeUrls.has(t.streamUrl))
      .filter((t) => coreTitle(t.title) === coreTitle(title)
        && primaryArtist(t.artist) === primaryArtist(artist)
        && (!duration || !t.duration || Math.abs(t.duration - duration) <= 8))
      .map((t) => ({ t, s: matchScore(t, title, artist) }))
      .sort((a, b) => b.s - a.s)[0];
    return best && best.s >= 7 ? best.t : null;
  } catch {
    return null;
  }
}
