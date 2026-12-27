// Offline downloads: full-song blobs in their own Dexie database
// ('mj-downloads'), kept separate from the library DB in src/db.ts.
//
// Streams come from streamFor() (Saavn quality URL or Audius stream) — the
// same full-length audio used for playback, never a preview.

import Dexie, { type Table } from 'dexie';
import type { Quality, Track } from '../types';
import { streamFor } from './saavn';

export interface DownloadRow {
  trackId: string;
  track: Track;
  blob: Blob;
  /** Blob size in bytes. */
  size: number;
  /** Downloaded-at timestamp (ms). */
  at: number;
  quality?: Quality;
}

/** Download metadata without the audio blob (for listing). */
export type DownloadMeta = Omit<DownloadRow, 'blob'>;

export interface DownloadProgress {
  trackId: string;
  /** Bytes received so far. */
  received: number;
  /** Total bytes when the server sends Content-Length, else undefined. */
  total?: number;
  /** 0..1 when total is known, else undefined. */
  ratio?: number;
}

class DownloadsDB extends Dexie {
  downloads!: Table<DownloadRow, string>;
  constructor() {
    super('mj-downloads');
    this.version(1).stores({ downloads: 'trackId, at' });
  }
}

const downloadsDb = new DownloadsDB();

/** Live object URLs per track, so repeat plays reuse one URL. */
const objectUrls = new Map<string, string>();

/**
 * Download a track's full stream at `quality` and store it for offline play.
 * Re-downloading at the same quality is a no-op returning the stored row;
 * a different quality replaces it. `onProgress` fires as bytes arrive.
 */
export async function downloadTrack(
  track: Track,
  quality: Quality,
  onProgress?: (p: DownloadProgress) => void,
): Promise<DownloadRow> {
  const existing = await downloadsDb.downloads.get(track.id);
  if (existing && existing.quality === quality && existing.blob?.size) {
    onProgress?.({ trackId: track.id, received: existing.size, total: existing.size, ratio: 1 });
    return existing;
  }

  const url = streamFor(track, quality);
  if (!url) throw new Error(`No stream available to download "${track.title}".`);

  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error('Download failed — check your connection and try again.');
  }
  if (!res.ok) throw new Error(`Download failed (HTTP ${res.status}). Try again or pick another quality.`);

  const total = Number(res.headers.get('content-length')) || undefined;
  const type = res.headers.get('content-type') || 'audio/mp4';
  let blob: Blob;
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const chunks: BlobPart[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        onProgress?.({
          trackId: track.id,
          received,
          total,
          ratio: total ? Math.min(1, received / total) : undefined,
        });
      }
    }
    blob = new Blob(chunks, { type });
  } else {
    blob = await res.blob();
  }
  if (!blob.size) throw new Error('Download came back empty. Try again.');

  const row: DownloadRow = {
    trackId: track.id,
    track,
    blob,
    size: blob.size,
    at: Date.now(),
    quality,
  };
  try {
    await downloadsDb.downloads.put(row);
  } catch (e) {
    if (e instanceof Error && /quota/i.test(e.name + e.message)) {
      throw new Error('Device storage is full — delete some downloads and try again.');
    }
    throw e;
  }
  revokeObjectUrl(track.id); // stale URL would point at the old quality
  onProgress?.({ trackId: track.id, received: row.size, total: row.size, ratio: 1 });
  return row;
}

/** All downloads, newest first, without loading audio blobs into the list. */
export async function listDownloads(): Promise<DownloadMeta[]> {
  const rows = await downloadsDb.downloads.orderBy('at').reverse().toArray();
  return rows.map(({ blob: _blob, ...meta }) => meta);
}

/** Full stored row (including blob) for one track, if downloaded. */
export function getDownload(trackId: string): Promise<DownloadRow | undefined> {
  return downloadsDb.downloads.get(trackId);
}

export async function isDownloaded(trackId: string): Promise<boolean> {
  return (await downloadsDb.downloads.get(trackId)) !== undefined;
}

export async function deleteDownload(trackId: string): Promise<void> {
  revokeObjectUrl(trackId);
  await downloadsDb.downloads.delete(trackId);
}

/** Total bytes used by all downloads. */
export async function downloadsSize(): Promise<number> {
  let total = 0;
  await downloadsDb.downloads.each((row) => {
    total += row.size || row.blob?.size || 0;
  });
  return total;
}

/** Singular alias. */
export const downloadSize = downloadsSize;

/**
 * Object URL for offline playback of a downloaded track, or null when the
 * track is not downloaded. URLs are cached and revoked on delete/replace.
 */
export async function objectUrlFor(trackId: string): Promise<string | null> {
  const cached = objectUrls.get(trackId);
  if (cached) return cached;
  const row = await downloadsDb.downloads.get(trackId);
  if (!row?.blob) return null;
  const url = URL.createObjectURL(row.blob);
  objectUrls.set(trackId, url);
  return url;
}

export function revokeObjectUrl(trackId: string): void {
  const url = objectUrls.get(trackId);
  if (url) {
    URL.revokeObjectURL(url);
    objectUrls.delete(trackId);
  }
}

/** "12.4 MB" style formatting for the downloads screen. */
export function formatBytes(bytes: number): string {
  if (!isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log10(bytes) / 3));
  const value = bytes / 1000 ** i;
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}
