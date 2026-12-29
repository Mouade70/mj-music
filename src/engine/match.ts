// Match imported items (Spotify/Deezer/file) to full playable streams.
// ISRC is carried onto the matched track; duration closeness breaks ties
// between same-title versions. Unmatched items are counted, never faked.

import type { Track } from '../types';
import type { ImportItem } from './importer';
import { searchSongs } from './saavn';
import { rankTracks } from './rank';
import { enrichArtwork } from './artwork';

export interface MatchResult { tracks: Track[]; missed: number }

export async function matchItems(
  items: ImportItem[],
  onProgress?: (done: number, total: number) => void,
): Promise<MatchResult> {
  const capped = items.slice(0, 1000); // long YouTube playlists
  const matched: (Track | null)[] = new Array(capped.length).fill(null);
  let done = 0;
  const BATCH = 5;
  for (let i = 0; i < capped.length; i += BATCH) {
    await Promise.all(capped.slice(i, i + BATCH).map(async (item, j) => {
      try {
        const q = `${item.title} ${item.artist}`;
        const hits = await searchSongs(q, 8);
        const ranked = rankTracks(hits, q)
          .map((r) => ({
            r,
            score: r.score + (item.duration && r.duration
              ? Math.max(0, 6 - Math.abs(r.duration - item.duration) / 5)
              : 0),
          }))
          .sort((a, b) => b.score - a.score);
        const best = ranked[0];
        if (best && best.score > 4) {
          matched[i + j] = { ...best.r, ...(item.isrc ? { isrc: item.isrc } : {}) };
        }
      } catch { /* counted as missed below */ }
      onProgress?.(++done, capped.length);
    }));
  }
  const tracks = matched.filter((t): t is Track => !!t);
  return { tracks: await enrichArtwork(tracks), missed: capped.length - tracks.length };
}
