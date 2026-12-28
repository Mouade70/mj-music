// Offline downloads: full-song blobs in their own Dexie database
// ('mj-downloads'), kept separate from the library DB in src/db.ts.
//
// Streams come from streamFor() (Saavn quality URL or Audius stream) — the
// same full-length audio used for playback, never a preview. Both CDNs send
// CORS `*` + Accept-Ranges and answer Range with 206 (verified live
// 2026-12-27: Saavn aac.saavncdn.com and Audius R2), which is what makes
// in-browser download + resume possible at all.
//
// Upgrades (2026-12-27) over the original single-shot fetch:
//  - Resume: partial bytes persist in a `partials` table; a dropped
//    connection (or app restart) resumes with `Range: bytes=N-` instead of
//    restarting a 4–10 MB file. Servers ignoring Range (200) restart cleanly.
//  - Automatic retry with backoff on network drops (resuming each time).
//  - Cancel via AbortSignal; partial is kept for later resume unless
//    `discardPartialOnCancel` is set.
//  - Size verification against Content-Length/Content-Range total — a
//    truncated blob is never stored as a "downloaded" track.
//  - Concurrent calls for the same track+quality share one download
//    (MM004 composite dedupe key); other qualities queue behind it.
//  - Export helper: save a downloaded blob as a real file (share sheet /
//    anchor download) with a sanitised "Artist - Title.ext" filename.
// Offline playback: objectUrlFor() (used by store.ts before streaming).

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
  /** Bytes received so far (including resumed bytes). */
  received: number;
  /** Total bytes when the server reports it, else undefined. */
  total?: number;
  /** 0..1 when total is known, else undefined. */
  ratio?: number;
  /** True when this download resumed from stored partial bytes. */
  resumed?: boolean;
}

export interface DownloadOptions {
  signal?: AbortSignal;
  discardPartialOnCancel?: boolean;
  /** Network-drop retries before giving up (default 3). */
  retries?: number;
}

interface PartialRow {
  trackId: string;
  track: Track;
  quality: Quality;
  /** Bytes downloaded so far, as one blob. */
  blob: Blob;
  received: number;
  total?: number;
  type: string;
  at: number;
}

class DownloadsDB extends Dexie {
  downloads!: Table<DownloadRow, string>;
  partials!: Table<PartialRow, string>;
  constructor() {
    super('mj-downloads');
    this.version(1).stores({ downloads: 'trackId, at' });
    this.version(2).stores({ downloads: 'trackId, at', partials: 'trackId, at' });
  }
}

const downloadsDb = new DownloadsDB();

/** Live object URLs per track, so repeat plays reuse one URL. */
const objectUrls = new Map<string, string>();

/**
 * MM004 dedupe key: track + quality. The old track-only key made a 320kbps
 * request silently join (and return) an in-flight 96kbps download.
 */
export function downloadKey(trackId: string, quality: Quality): string {
  return `${trackId}|${quality}`;
}

interface InflightDownload {
  job: Promise<DownloadRow>;
  /** Aborts the underlying transfer once the last waiter cancels. */
  controller: AbortController;
  /** Callers still interested in the result (by identity token). */
  waiters: Set<object>;
  /** Progress callbacks of all joined callers. */
  progressCbs: Set<(p: DownloadProgress) => void>;
  settled: boolean;
}

/** In-flight downloads by composite key, so double-taps share one transfer. */
const inflight = new Map<string, InflightDownload>();
/**
 * Per-track tail promise: different qualities of the same track are distinct
 * dedupe keys but share the partials/downloads rows (keyed by trackId), so
 * their transfers are serialised instead of clobbering each other.
 */
const trackTails = new Map<string, Promise<void>>();

/** Parse "bytes 100000-100999/4230882" -> { start, end, total }. */
export function parseContentRange(
  header: string | null,
): { start: number; end: number; total?: number } | null {
  const m = header?.match(/bytes\s+(\d+)-(\d+)\/(\d+|\*)/i);
  if (!m) return null;
  return {
    start: Number(m[1]),
    end: Number(m[2]),
    total: m[3] === '*' ? undefined : Number(m[3]),
  };
}

/**
 * Decide how to treat a response when resuming at `received` bytes:
 * 206 starting exactly at `received` -> append; 200 -> server ignored the
 * Range, restart from scratch; anything else -> fail.
 */
export function resumeDecision(
  status: number,
  received: number,
  contentRange: string | null,
): 'append' | 'restart' | 'fail' {
  if (received <= 0) return status === 200 || status === 206 ? 'restart' : 'fail';
  if (status === 200) return 'restart';
  if (status === 206) {
    const range = parseContentRange(contentRange);
    return range && range.start === received ? 'append' : 'fail';
  }
  return 'fail';
}

const abortError = () => {
  const e = new Error('Download cancelled.');
  e.name = 'AbortError';
  return e;
};

async function downloadOnce(
  track: Track,
  quality: Quality,
  onProgress: ((p: DownloadProgress) => void) | undefined,
  opts: DownloadOptions,
): Promise<DownloadRow> {
  if (opts.signal?.aborted) throw abortError();
  const existing = await downloadsDb.downloads.get(track.id);
  if (existing && existing.quality === quality && existing.blob?.size) {
    onProgress?.({ trackId: track.id, received: existing.size, total: existing.size, ratio: 1 });
    return existing;
  }

  const url = streamFor(track, quality);
  if (!url) throw new Error(`No stream available to download "${track.title}".`);

  // Resume state from a previous attempt at the same quality.
  let partial = await downloadsDb.partials.get(track.id).catch(() => undefined);
  if (partial && (partial.quality !== quality || !partial.blob?.size)) {
    await downloadsDb.partials.delete(track.id).catch(() => {});
    partial = undefined;
  }
  let received = partial?.received || 0;
  let chunks: BlobPart[] = partial ? [partial.blob] : [];
  let total = partial?.total;
  let type = partial?.type || 'audio/mp4';
  const resumed = received > 0;

  const persistPartial = async () => {
    if (!received) return;
    await downloadsDb.partials
      .put({
        trackId: track.id,
        track,
        quality,
        blob: new Blob(chunks, { type }),
        received,
        total,
        type,
        at: Date.now(),
      })
      .catch(() => {}); // partial persistence is best-effort (quota etc.)
  };

  const retries = opts.retries ?? 3;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= retries; attempt++) {
    if (opts.signal?.aborted) throw abortError();
    try {
      const headers: Record<string, string> = {};
      if (received > 0) headers.Range = `bytes=${received}-`;
      const res = await fetch(url, { headers, signal: opts.signal });
      const decision = resumeDecision(res.status, received, res.headers.get('content-range'));
      if (decision === 'fail') {
        throw new Error(`Download failed (HTTP ${res.status}). Try again or pick another quality.`);
      }
      if (decision === 'restart' && received > 0) {
        received = 0;
        chunks = [];
        total = undefined;
      }
      const range = parseContentRange(res.headers.get('content-range'));
      total =
        range?.total ??
        (Number(res.headers.get('content-length')) || undefined) ??
        total;
      // A 206 without a total in Content-Range: content-length is the rest.
      if (res.status === 206 && !range?.total) {
        const rest = Number(res.headers.get('content-length'));
        if (rest) total = received + rest;
      }
      type = res.headers.get('content-type') || type;

      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        let sincePersist = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            sincePersist += value.byteLength;
            onProgress?.({
              trackId: track.id,
              received,
              total,
              ratio: total ? Math.min(1, received / total) : undefined,
              resumed,
            });
            if (sincePersist >= 512 * 1024) {
              sincePersist = 0;
              void persistPartial(); // survive an app kill mid-download
            }
          }
        }
      } else {
        const blob = await res.blob();
        chunks = received ? [...chunks, blob] : [blob];
        received += blob.size;
      }
      lastError = null;
      break;
    } catch (e) {
      if (opts.signal?.aborted || (e instanceof Error && e.name === 'AbortError')) {
        await persistPartial();
        if (opts.discardPartialOnCancel) await downloadsDb.partials.delete(track.id).catch(() => {});
        throw abortError();
      }
      lastError = e instanceof Error ? e : new Error('Download failed.');
      await persistPartial();
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
      }
    }
  }
  if (lastError) {
    throw new Error(
      received > 0
        ? 'Download interrupted — progress saved, tap download to resume.'
        : 'Download failed — check your connection and try again.',
    );
  }

  const blob = new Blob(chunks, { type });
  if (!blob.size) throw new Error('Download came back empty. Try again.');
  if (total && blob.size < total) {
    await persistPartial();
    throw new Error('Download interrupted — progress saved, tap download to resume.');
  }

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
  await downloadsDb.partials.delete(track.id).catch(() => {});
  revokeObjectUrl(track.id); // stale URL would point at the old quality
  onProgress?.({ trackId: track.id, received: row.size, total: row.size, ratio: 1, resumed });
  return row;
}

/**
 * Download a track's full stream at `quality` and store it for offline play.
 * Re-downloading at the same quality is a no-op returning the stored row;
 * a different quality replaces it. Interrupted downloads resume from stored
 * partial bytes. `onProgress` fires as bytes arrive.
 */
export function downloadTrack(
  track: Track,
  quality: Quality,
  onProgress?: (p: DownloadProgress) => void,
  opts: DownloadOptions = {},
): Promise<DownloadRow> {
  if (opts.signal?.aborted) return Promise.reject(abortError());
  const key = downloadKey(track.id, quality);

  let entry = inflight.get(key);
  if (!entry || entry.settled) {
    const controller = new AbortController();
    const created: InflightDownload = {
      // Assigned below; the closure only runs after creation completes.
      job: undefined as unknown as Promise<DownloadRow>,
      controller,
      waiters: new Set(),
      progressCbs: new Set(),
      settled: false,
    };
    const emitProgress = (p: DownloadProgress) => {
      for (const cb of created.progressCbs) {
        try { cb(p); } catch { /* a broken progress listener must not kill the download */ }
      }
    };
    // Serialise behind any other-quality transfer of the same track.
    const tail = trackTails.get(track.id) ?? Promise.resolve();
    const job = tail
      .then(() =>
        downloadOnce(track, quality, emitProgress, {
          ...opts,
          signal: controller.signal,
        }),
      )
      .finally(() => {
        created.settled = true;
        if (inflight.get(key) === created) inflight.delete(key);
      });
    created.job = job;
    const newTail = job.then(
      () => undefined,
      () => undefined,
    );
    trackTails.set(track.id, newTail);
    void newTail.then(() => {
      if (trackTails.get(track.id) === newTail) trackTails.delete(track.id);
    });
    inflight.set(key, created);
    entry = created;
  }

  // Join the shared job. This caller's signal only detaches this caller;
  // the transfer itself is aborted when its last waiter cancels (the old
  // code started a second, racing transfer whenever a signal was passed).
  const joined = entry;
  const waiter = {};
  joined.waiters.add(waiter);
  if (onProgress) joined.progressCbs.add(onProgress);
  return new Promise<DownloadRow>((resolve, reject) => {
    const detach = () => {
      joined.waiters.delete(waiter);
      if (onProgress) joined.progressCbs.delete(onProgress);
      opts.signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      detach();
      if (!joined.settled && joined.waiters.size === 0) joined.controller.abort();
      reject(abortError());
    };
    if (opts.signal) {
      if (opts.signal.aborted) { onAbort(); return; }
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }
    joined.job.then(
      (row) => { detach(); resolve(row); },
      (err) => { detach(); reject(err); },
    );
  });
}

/** Bytes already stored toward an unfinished download (0 when none). */
export async function partialBytes(trackId: string): Promise<number> {
  const row = await downloadsDb.partials.get(trackId).catch(() => undefined);
  return row?.received || 0;
}

/** Discard stored partial bytes for a track. */
export async function discardPartial(trackId: string): Promise<void> {
  await downloadsDb.partials.delete(trackId).catch(() => {});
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
  await downloadsDb.partials.delete(trackId).catch(() => {});
}

/** Total bytes used by all downloads (partials included). */
export async function downloadsSize(): Promise<number> {
  let total = 0;
  await downloadsDb.downloads.each((row) => {
    total += row.size || row.blob?.size || 0;
  });
  await downloadsDb.partials.each((row) => {
    total += row.received || 0;
  }).catch(() => {});
  return total;
}

/** Singular alias. */
export const downloadSize = downloadsSize;

/**
 * Object URL for offline playback of a downloaded track, or null when the
 * track is not downloaded. URLs are cached and revoked on delete/replace.
 * store.ts tries this before any network stream, so downloads play offline.
 */
export async function objectUrlFor(trackId: string): Promise<string | null> {
  const cached = objectUrls.get(trackId);
  if (cached) return cached;
  const row = await downloadsDb.downloads.get(trackId);
  if (!row?.blob?.size) return null;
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

/* ---------------- Export to a real file ---------------- */

const EXT_BY_TYPE: Record<string, string> = {
  'audio/mp4': 'm4a',
  'audio/x-m4a': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'audio/wav': 'wav',
  'audio/flac': 'flac',
};

/** "Artist - Title.m4a", filesystem-safe (keeps Arabic and other scripts). */
export function exportFilename(track: Track, blobType?: string): string {
  const ext = EXT_BY_TYPE[(blobType || '').split(';')[0].trim().toLowerCase()] || 'm4a';
  const base = `${track.artist} - ${track.title}`
    // eslint-disable-next-line no-control-regex -- strip control chars from filenames
    .replace(/[\\/:*?"<>| -]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '');
  return `${base || 'track'}.${ext}`;
}

/** The stored blob + filename for export, or null when not downloaded. */
export async function exportDownload(
  trackId: string,
): Promise<{ blob: Blob; filename: string; track: Track } | null> {
  const row = await downloadsDb.downloads.get(trackId);
  if (!row?.blob?.size) return null;
  return { blob: row.blob, filename: exportFilename(row.track, row.blob.type), track: row.track };
}

/**
 * Save a downloaded track as a file: Web Share sheet when the platform can
 * share files (mobile), otherwise an anchor download. Returns how it went;
 * 'unavailable' when the track is not downloaded (download it first).
 */
export async function exportToFile(
  trackId: string,
): Promise<'shared' | 'saved' | 'unavailable'> {
  const data = await exportDownload(trackId);
  if (!data) return 'unavailable';
  const file = new File([data.blob], data.filename, { type: data.blob.type || 'audio/mp4' });
  const nav = navigator as Navigator & {
    canShare?: (d: { files: File[] }) => boolean;
    share?: (d: { files: File[]; title?: string }) => Promise<void>;
  };
  if (nav.canShare?.({ files: [file] }) && nav.share) {
    try {
      await nav.share({ files: [file], title: data.filename });
      return 'shared';
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') return 'shared'; // user dismissed
      // fall through to anchor download
    }
  }
  const url = URL.createObjectURL(data.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = data.filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return 'saved';
}

/** "12.4 MB" style formatting for the downloads screen. */
export function formatBytes(bytes: number): string {
  if (!isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log10(bytes) / 3));
  const value = bytes / 1000 ** i;
  return `${value >= 100 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
}
