// Audius fallback — independent catalogue, full streams, CORS-open.
// Only confident, non-gated, actually-streamable matches are returned.
//
// Fixes (2026-12-27): the old filter checked is_stream_gated but not
// is_streamable, so dead rows could surface and 403 on play (verified live:
// gated rows answer {"code":403,"error":"track not streamable"}); genre/mood
// were stuffed into `album` (kept for back-compat) but never exposed as
// metadata for filtering; no timeout.

import type { Track } from '../types';
import type { EnrichedTrack } from './filters';
import { matchScore } from './saavn';

const APP = 'MJMusic';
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
        // A verified Audius account is a weak official signal; search.ts
        // still requires an iTunes/Deezer reference for `verified`.
        verifiedBy: r.user?.is_verified ? ['audius-verified-account'] : undefined,
        streamUrl: `https://api.audius.co/v1/tracks/${r.id}/stream?app_name=${APP}`,
      }),
    );
}

export async function audiusMatch(title: string, artist: string): Promise<Track | null> {
  try {
    const hits = await searchAudius(`${title} ${artist}`, 8);
    const best = hits
      .map((t) => ({ t, s: matchScore(t, title, artist) }))
      .sort((a, b) => b.s - a.s)[0];
    return best && best.s >= 7 ? best.t : null;
  } catch {
    return null;
  }
}
