// Playlist mirror export — SongMirror-inspired, implemented locally.
//
// SongMirror (github.com/ahnafnafee/songmirror, MIT) is a self-hosted
// Python/Docker playlist-sync service; it cannot be embedded in a PWA.
// What MJ Music takes from it (ideas, not code): portable playlist files
// with ISRC preserved, so a library can move between MJ Music, SongMirror,
// Soundiiz/TuneMyMusic and the streaming services without losing identity.
// Matching on import is ISRC-aware where the file provides it, then
// scored title/artist (see importer.ts + rank.ts).

import type { Track } from '../types';

export interface MirrorTrack {
  title: string;
  artist: string;
  album: string;
  isrc: string;
  duration: number;
}

const toMirror = (t: Track & { isrc?: string }): MirrorTrack => ({
  title: t.title, artist: t.artist, album: t.album || '',
  isrc: t.isrc || '', duration: Math.round(t.duration || 0),
});

const csvCell = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;

export function exportCSV(name: string, tracks: Track[]): { filename: string; text: string } {
  const rows = tracks.map(toMirror).map((t) =>
    [t.title, t.artist, t.album, t.isrc, t.duration].map(csvCell).join(','));
  return {
    filename: `${name}.csv`,
    text: ['Title,Artist,Album,ISRC,Duration', ...rows].join('\n'),
  };
}

/** Soundiiz/SongMirror-style JSON backup. */
export function exportJSON(name: string, tracks: Track[]): { filename: string; text: string } {
  return {
    filename: `${name}.json`,
    text: JSON.stringify({
      name, source: 'MJ Music', exportedAt: new Date().toISOString(),
      tracks: tracks.map(toMirror),
    }, null, 2),
  };
}

export function exportM3U8(name: string, tracks: Track[]): { filename: string; text: string } {
  const lines = ['#EXTM3U', `#PLAYLIST:${name}`];
  for (const t of tracks.map(toMirror)) {
    lines.push(`#EXTINF:${t.duration},${t.artist} - ${t.title}`);
    if (t.isrc) lines.push(`#EXTISRC:${t.isrc}`);
    lines.push(`${t.artist} - ${t.title}`);
  }
  return { filename: `${name}.m3u8`, text: lines.join('\n') };
}

export function downloadText(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
