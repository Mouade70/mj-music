// Audius fallback — independent catalogue, full streams, CORS-open.
// Only confident, non-gated matches are ever returned.
import type { Track } from '../types';
import { matchScore } from './saavn';

const APP = 'MJMusic';
/* eslint-disable @typescript-eslint/no-explicit-any */
export async function searchAudius(query: string, limit = 12): Promise<Track[]> {
  const res = await fetch(`https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&app_name=${APP}`);
  if (!res.ok) throw new Error(`Audius HTTP ${res.status}`);
  const json = await res.json();
  return (json.data || [])
    .filter((r: any) => !r.is_stream_gated && r.duration > 45)
    .slice(0, limit)
    .map((r: any): Track => ({
      id: `audius:${r.id}`, source: 'audius', sourceId: String(r.id),
      title: r.title, artist: r.user?.name || 'Unknown artist',
      album: r.genre || undefined,
      cover: r.artwork?.['480x480'] || r.artwork?.['150x150'] || '',
      duration: r.duration || 0,
      streamUrl: `https://api.audius.co/v1/tracks/${r.id}/stream?app_name=${APP}`,
    }));
}
export async function audiusMatch(title: string, artist: string): Promise<Track | null> {
  try {
    const hits = await searchAudius(`${title} ${artist}`, 8);
    const best = hits.map((t) => ({ t, s: matchScore(t, title, artist) })).sort((a, b) => b.s - a.s)[0];
    return best && best.s >= 7 ? best.t : null;
  } catch { return null; }
}
