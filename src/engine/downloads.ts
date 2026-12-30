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

/** Parse a 416 Content-Range (bytes star-slash total) -> total, else null. */
export function parseUnsatisfiableRange(header: string | null): number | null {
  const m = header?.match(/bytes\s+\*\/(\d+)/i);
  if (!m) return null;
  const total = Number(m[1]);
  return Number.isSafeInteger(total) && total >= 0 ? total : null;
}

/**
 * A 416 is proof of completion ONLY when the server's stated total
 * (or a total we already verified from earlier headers) equals the
 * bytes we hold. The old code treated any 416 with unknown total as
 * "complete", storing truncated partials as finished downloads when
 * the CDN object had changed/shrunk. Incomplete/unknown 416s restart
 * cleanly once instead of being stored.
 */
export function rangeNotSatisfiableDecision(
  received: number,
  contentRange: string | null,
  expectedTotal?: number,
): 'complete' | 'restart' | 'fail' {
  if (received <= 0) return 'fail';
  const stated = parseUnsatisfiableRange(contentRange);
  const total = stated ?? expectedTotal;
  if (total != null && expectedTotal != null && stated != null && stated !== expectedTotal)
    return 'restart'; // object changed under our partial: bytes are not one file
  if (total != null) return received === total ? 'complete' : 'restart';
  return 'restart'; // no total stated: 416 alone proves nothing
}

/** Sniff the real container from magic bytes. CDNs routinely label
 *  MP3/AAC bytes audio/mp4 (or octet-stream); trusting the header
 *  produced .m4a exports that players reject. Returns null if unknown. */
export function sniffAudioType(head: Uint8Array): string | null {
  const ascii = (o: number, n: number) => String.fromCharCode(...head.subarray(o, o + n));
  if (head.length >= 12 && ascii(4, 4) === 'ftyp') {
    const brand = ascii(8, 4);
    if (/^(M4A |M4B |mp41|mp42|isom|iso2|avc1|dash)/.test(brand)) return 'audio/mp4';
    return 'audio/mp4';
  }
  if (ascii(0, 3) === 'ID3' || (head[0] === 0xff && (head[1] & 0xe0) === 0xe0)) return 'audio/mpeg';
  if (ascii(0, 4) === 'OggS') return 'audio/ogg';
  if (ascii(0, 4) === 'fLaC') return 'audio/flac';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WAVE') return 'audio/wav';
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'audio/webm';
  if (head[0] === 0xff && (head[1] & 0xf6) === 0xf0) return 'audio/aac';
  return null;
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
  expectedTotal?: number,
): 'append' | 'restart' | 'fail' {
  if (received < 0 || (expectedTotal != null && received > expectedTotal)) return 'fail';
  if (received <= 0) {
    if (status === 206) {
      const range = parseContentRange(contentRange);
      return range && isValidRange(range, expectedTotal) && range.start === 0 ? 'restart' : 'fail';
    }
    return status === 200 ? 'restart' : 'fail';
  }
  if (status === 416) {
    return rangeNotSatisfiableDecision(received, contentRange, expectedTotal) === 'complete'
      ? 'append' : 'restart';
  }
  if (status === 200) return 'restart';
  if (status === 206) {
    const range = parseContentRange(contentRange);
    return range && range.start === received && isValidRange(range, expectedTotal) ? 'append' : 'fail';
  }
  return 'fail';
}

/** A Content-Range is only believable when end >= start, end < total
 *  (when total is known), and it agrees with the total we already
 *  recorded for this partial. Anything else is a corrupt/mismatched
 *  resume and must not be appended to stored bytes. */
export function isValidRange(
  range: { start: number; end: number; total?: number },
  expectedTotal?: number,
): boolean {
  if (!Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end)) return false;
  if (range.start < 0 || range.end < range.start) return false;
  if (range.total != null) {
    if (!Number.isSafeInteger(range.total) || range.total <= 0) return false;
    if (range.end >= range.total) return false;
    if (expectedTotal != null && range.total !== expectedTotal) return false;
  }
  if (expectedTotal != null && range.end >= expectedTotal) return false;
  return true;
}

/**
 * Exact byte count this response body must deliver, from its headers:
 * 206 -> Content-Range end-start+1; 200 -> Content-Length. Returns
 * undefined when the server gives no trustworthy length, and -1 when
 * the headers contradict each other (range length != content-length,
 * or the range would run past the known total).
 */
export function expectedResponseBytes(
  status: number,
  contentRange: string | null,
  contentLength: string | null,
  alreadyReceived = 0,
  expectedTotal?: number,
): number | undefined {
  const length = Number(contentLength);
  const hasLength = Number.isSafeInteger(length) && length >= 0 && contentLength != null && contentLength !== '';
  if (status === 206) {
    const range = parseContentRange(contentRange);
    if (!range || !isValidRange(range, expectedTotal)) return -1;
    const span = range.end - range.start + 1;
    if (hasLength && length !== span) return -1;
    if (expectedTotal != null && alreadyReceived + span > expectedTotal) return -1;
    return span;
  }
  if (status === 200) {
    if (!hasLength) return undefined;
    if (expectedTotal != null && length !== expectedTotal) return -1;
    return length;
  }
  return -1;
}

/** Final size verdict: exact match required when total is known —
 *  oversize is corruption, not a bonus. */
export function sizeVerdict(size: number, total?: number): 'ok' | 'short' | 'oversize' {
  if (total == null) return size > 0 ? 'ok' : 'short';
  if (size < total) return 'short';
  if (size > total) return 'oversize';
  return 'ok';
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

  let url = streamFor(track, quality);
  if (!url && (track.ytVideoId || track.source === 'ytmusic')) {
    // Pure YTM track (no Saavn streams preserved): resolve a direct
    // stream for the in-app download. Bot-blocked -> honest failure,
    // downloads of Saavn/Audius/local tracks are untouched.
    const { resolveYtStream } = await import('./ytmusic');
    const stream = await resolveYtStream(track.ytVideoId || track.sourceId,
      quality === '96kbps' ? 'low' : quality === '160kbps' ? 'medium' : 'high')
      .catch(() => null);
    url = stream?.url;
  }
  if (!url) throw new Error(`No stream available to download "${track.title}".`);

  // Resume state from a previous attempt at the same quality.
  let partial = await downloadsDb.partials.get(track.id).catch(() => undefined);
  if (partial && (partial.quality !== quality || !partial.blob?.size
    || partial.received !== partial.blob.size
    || (partial.total != null && partial.received > partial.total))) {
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
  let restartedAfter416 = false;
  let lastError: Error | null = null;
  let failures = 0;
  // Iterations are not only failures: a server may answer a resume
  // with a capped 206 chunk, so keep requesting the next range until
  // the known total is reached (bounded, failures still capped).
  for (let attempt = 0; attempt < 100; attempt++) {
    if (opts.signal?.aborted) throw abortError();
    // Snapshot so a corrupt/oversize response can be rejected without
    // poisoning the stored partial with its bytes.
    const snap = { received, chunks: [...chunks], total };
    let clearStall: () => void = () => {};
    let bumpStall: () => void = () => {};
    try {
      const headers: Record<string, string> = {};
      if (received > 0) headers.Range = `bytes=${received}-`;
      // Stall deadline: headers + each body chunk must arrive; a CDN
      // that accepts then goes silent must not hang the download (and
      // its per-track queue) forever. Caller abort still wins.
      const stall = new AbortController();
      let stallTimer = setTimeout(() => stall.abort(new Error('download-stalled')), 30_000);
      bumpStall = () => { clearTimeout(stallTimer); stallTimer = setTimeout(() => stall.abort(new Error('download-stalled')), 30_000); };
      clearStall = () => { clearTimeout(stallTimer); opts.signal?.removeEventListener('abort', onCallerAbort); };
      const onCallerAbort = () => stall.abort(opts.signal?.reason);
      if (opts.signal?.aborted) onCallerAbort();
      else opts.signal?.addEventListener('abort', onCallerAbort, { once: true });
      const res = await fetch(url, { headers, signal: stall.signal });
      bumpStall();
      if (res.status === 416 && received > 0) {
        const verdict416 = rangeNotSatisfiableDecision(received, res.headers.get('content-range'), total);
        clearStall();
        if (verdict416 === 'complete') {
          total = received;
          lastError = null;
          break;
        }
        if (restartedAfter416) throw new Error('Download source rejected the resume range.');
        restartedAfter416 = true;
        received = 0; chunks = []; total = undefined;
        await downloadsDb.partials.delete(track.id).catch(() => {});
        continue;
      }
      const decision = resumeDecision(res.status, received, res.headers.get('content-range'), total);
      if (decision === 'fail') {
        throw new Error(`Download failed (HTTP ${res.status}). Try again or pick another quality.`);
      }
      if (decision === 'restart' && received > 0) {
        received = 0;
        chunks = [];
        total = undefined;
      }
      const range = parseContentRange(res.headers.get('content-range'));
      // Header cross-validation BEFORE reading the body: range span,
      // content-length and the recorded total must all agree.
      const expected = expectedResponseBytes(
        res.status, res.headers.get('content-range'),
        res.headers.get('content-length'), received, total);
      if (expected === -1) {
        throw new Error('Download source sent inconsistent size headers. Try again or pick another quality.');
      }
      const attemptStart = received;
      const attemptExpected = expected;
      total =
        range?.total ??
        (res.status === 200 ? (Number(res.headers.get('content-length')) || undefined) : undefined) ??
        total;
      // A 206 without a stated total does NOT prove end-of-file (the
      // server may cap chunks): total stays unknown and the loop
      // probes the next range; a 416 then proves completion.
      const headerType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      if (headerType && headerType !== 'application/octet-stream' && headerType !== 'binary/octet-stream')
        type = headerType === 'video/mp4' ? 'audio/mp4' : headerType;

      if (res.body && typeof res.body.getReader === 'function') {
        const reader = res.body.getReader();
        let sincePersist = 0;
        for (;;) {
          const { done, value } = await reader.read();
          bumpStall();
          if (done) break;
          if (value) {
            if (attemptExpected != null && received - attemptStart + value.byteLength > attemptExpected) {
              await reader.cancel().catch(() => {});
              throw new Error('Download source sent more bytes than it promised.');
            }
            if (total != null && received + value.byteLength > total) {
              await reader.cancel().catch(() => {});
              throw new Error('Download source sent more bytes than the file size.');
            }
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
        if ((attemptExpected != null && blob.size !== attemptExpected)
          || (total != null && received + blob.size > total)) {
          throw new Error('Download source sent an unexpected number of bytes.');
        }
        chunks = received ? [...chunks, blob] : [blob];
        received += blob.size;
      }
      if (attemptExpected != null && received - attemptStart !== attemptExpected) {
        throw new Error('Download interrupted — progress saved, tap download to resume.');
      }
      clearStall();
      lastError = null;
      if (total != null && received < total) { await persistPartial(); continue; }
      if (total == null && res.status === 206) { await persistPartial(); continue; }
      break;
    } catch (e) {
      clearStall();
      if (opts.signal?.aborted || (e instanceof Error && e.name === 'AbortError')) {
        await persistPartial();
        if (opts.discardPartialOnCancel) await downloadsDb.partials.delete(track.id).catch(() => {});
        throw abortError();
      }
      lastError = e instanceof Error ? e : new Error('Download failed.');
      // Corrupt/oversize responses must not poison the partial: roll
      // back to the pre-attempt bytes before persisting/retrying.
      if (/more bytes|inconsistent size|unexpected number/.test(lastError.message)
        || (total != null && received > total)) {
        received = snap.received;
        chunks = snap.chunks;
        total = snap.total;
      }
      await persistPartial();
      failures++;
      if (failures > retries) break;
      await new Promise((r) => setTimeout(r, 600 * failures));
    }
  }
  if (lastError) {
    throw new Error(
      received > 0
        ? 'Download interrupted — progress saved, tap download to resume.'
        : 'Download failed — check your connection and try again.',
    );
  }

  let blob = new Blob(chunks, { type });
  if (!blob.size) throw new Error('Download came back empty. Try again.');
  // Container truth from magic bytes beats the CDN header (MP4 mismatch).
  try {
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    const sniffed = sniffAudioType(head);
    if (sniffed && sniffed !== type) { type = sniffed; blob = new Blob(chunks, { type }); }
  } catch { /* header type stands */ }
  const verdict = sizeVerdict(blob.size, total);
  if (verdict === 'short') {
    await persistPartial();
    throw new Error('Download interrupted — progress saved, tap download to resume.');
  }
  if (verdict === 'oversize') {
    // Never store a blob bigger than the file it claims to be, and
    // drop the corrupt partial so the next attempt starts clean.
    await downloadsDb.partials.delete(track.id).catch(() => {});
    throw new Error('Download was corrupted (larger than the source file). Try again.');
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
  'audio/aac': 'aac',
  'video/mp4': 'm4a',
};

/** "Artist - Title.m4a", filesystem-safe (keeps Arabic and other scripts). */
export function exportFilename(track: Track, blobType?: string): string {
  const ext = EXT_BY_TYPE[(blobType || '').split(';')[0].trim().toLowerCase()] || 'm4a';
  const base = `${track.artist} - ${track.title}`
    // eslint-disable-next-line no-control-regex -- strip control chars from filenames
    .replace(/[\\/:*?"<>|\u0000-]/g, ' ')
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
  let blob = row.blob;
  try {
    const sniffed = sniffAudioType(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
    if (sniffed && sniffed !== blob.type) blob = new Blob([blob], { type: sniffed });
  } catch { /* stored type stands */ }
  return { blob, filename: exportFilename(row.track, blob.type), track: row.track };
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
