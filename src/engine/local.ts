// Local audio import: the user's own files (mp3 / m4a / wav / ogg /
// flac / opus / aac / webm) stored as blobs in IndexedDB and played
// fully offline — long rain/study recordings included, with an
// optional per-file loop. Metadata (title/artist/album/cover) is
// parsed on-device from ID3v2, MP4 atoms, FLAC/Ogg Vorbis comments
// and WAV INFO; the filename is the fallback. Nothing is uploaded:
// the blob never leaves the device and library sync strips the
// embedded cover (see supabase.ts).
import { db, type LocalFileRow } from '../db';
import { isFlacFile, nativeFlacSupported, parseFlacStreamInfo, transcodeFlacToWav } from './flac';
import type { Track } from '../types';

export const AUDIO_EXTS = ['mp3', 'm4a', 'aac', 'wav', 'wave', 'ogg', 'oga', 'opus', 'flac', 'webm', 'mp4'];
export const AUDIO_ACCEPT =
  'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.oga,.opus,.flac,.webm,.mp4';

export function isAudioFile(name: string, type = ''): boolean {
  if (type.startsWith('audio/')) return true;
  const ext = name.toLowerCase().split('.').pop() || '';
  return AUDIO_EXTS.includes(ext);
}

/** Canonical MIME per extension. Android's file picker reports ''
    or application/octet-stream for many audio files (m4a/opus/flac
    especially); a blob stored with that type can be refused by the
    media element on the phone even though desktop Chrome sniffs it.
    The extension is the reliable signal here. */
const MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', aac: 'audio/aac',
  wav: 'audio/wav', wave: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/ogg; codecs=opus', flac: 'audio/flac', webm: 'audio/webm',
};
export function mimeForFile(name: string, type = ''): string {
  const ext = name.toLowerCase().split('.').pop() || '';
  if (MIME_BY_EXT[ext]) return MIME_BY_EXT[ext];
  return type.startsWith('audio/') ? type : 'audio/mpeg';
}

/** Stable id for the same file re-imported (name+size+mtime). */
export function localTrackId(name: string, size: number, lastModified: number): string {
  const s = `${name.toLowerCase()}|${size}|${lastModified}`;
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    h1 = Math.imul(h1 ^ s.charCodeAt(i), 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ s.charCodeAt(s.length - 1 - i), 0x85ebca6b) >>> 0;
  }
  return `local:${h1.toString(36)}${h2.toString(36)}`;
}

export interface LocalMeta {
  title?: string; artist?: string; album?: string;
  picture?: { mime: string; data: Uint8Array };
}

/** "Artist - Title (Official Audio).mp3" -> { artist, title }. */
export function filenameMeta(name: string): { title: string; artist?: string } {
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, '')
    .replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  const dash = base.match(/^(.{2,80}?)\s+[-–—]\s+(.+)$/);
  if (dash) return { artist: dash[1].trim(), title: dash[2].trim() };
  return { title: base || 'Audio' };
}

/* ---------------- byte helpers ---------------- */
const u32be = (b: Uint8Array, o: number) =>
  ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u32le = (b: Uint8Array, o: number) =>
  (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const ascii = (b: Uint8Array, o: number, n: number) =>
  String.fromCharCode(...b.subarray(o, o + n));
const clean = (s?: string) => (s || '').replace(/\0+/g, '').replace(/\s+/g, ' ').trim() || undefined;

function decodeText(bytes: Uint8Array, enc: number): string {
  try {
    if (enc === 1) return new TextDecoder('utf-16').decode(bytes);
    if (enc === 2) return new TextDecoder('utf-16be').decode(bytes);
    if (enc === 3) return new TextDecoder('utf-8').decode(bytes);
    return new TextDecoder('iso-8859-1').decode(bytes);
  } catch { return ''; }
}

/* ---------------- ID3v2 (mp3 / aac) ---------------- */
export function parseId3v2(b: Uint8Array): LocalMeta {
  const meta: LocalMeta = {};
  if (b.length < 10 || ascii(b, 0, 3) !== 'ID3') return meta;
  const major = b[3];
  const tagSize = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) |
    ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
  const end = Math.min(b.length, 10 + tagSize);
  let o = 10;
  // Extended header (v2.3/v2.4 flag 0x40) — skip it.
  if (b[5] & 0x40) {
    o += major === 4
      ? (((b[o] & 0x7f) << 21) | ((b[o + 1] & 0x7f) << 14) | ((b[o + 2] & 0x7f) << 7) | (b[o + 3] & 0x7f))
      : 4 + u32be(b, o);
  }
  while (o + 10 <= end) {
    const id = ascii(b, o, 4);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const size = major === 4
      ? (((b[o + 4] & 0x7f) << 21) | ((b[o + 5] & 0x7f) << 14) | ((b[o + 6] & 0x7f) << 7) | (b[o + 7] & 0x7f))
      : u32be(b, o + 4);
    const body = b.subarray(o + 10, Math.min(end, o + 10 + size));
    o += 10 + size;
    if (!body.length) continue;
    if (id === 'TIT2' || id === 'TPE1' || id === 'TALB') {
      const text = clean(decodeText(body.subarray(1), body[0]).split('\0')[0]);
      if (id === 'TIT2') meta.title = text;
      else if (id === 'TPE1') meta.artist = text;
      else meta.album = text;
    } else if (id === 'APIC' && !meta.picture) {
      const enc = body[0];
      let p = 1;
      while (p < body.length && body[p] !== 0) p++;
      const mime = ascii(body, 1, p - 1) || 'image/jpeg';
      p += 1 + 1; // mime NUL + picture type
      if (enc === 1 || enc === 2) { while (p + 1 < body.length && (body[p] || body[p + 1])) p += 2; p += 2; }
      else { while (p < body.length && body[p] !== 0) p++; p += 1; }
      if (p < body.length) meta.picture = { mime, data: body.slice(p) };
    }
  }
  return meta;
}

/** ID3v1 trailer (last 128 bytes) fallback. */
export function parseId3v1(b: Uint8Array): LocalMeta {
  if (b.length < 128 || ascii(b, 0, 3) !== 'TAG') return {};
  const field = (o: number, n: number) => clean(decodeText(b.subarray(o, o + n), 0));
  return { title: field(3, 30), artist: field(33, 30), album: field(63, 30) };
}

/* ---------------- Vorbis comments (FLAC / Ogg) ---------------- */
function parseVorbisComment(b: Uint8Array, o: number): LocalMeta {
  const meta: LocalMeta = {};
  try {
    const vendorLen = u32le(b, o); o += 4 + vendorLen;
    const count = u32le(b, o); o += 4;
    for (let i = 0; i < count && o + 4 <= b.length; i++) {
      const len = u32le(b, o); o += 4;
      const entry = new TextDecoder('utf-8').decode(b.subarray(o, o + len));
      o += len;
      const eq = entry.indexOf('=');
      if (eq < 1) continue;
      const key = entry.slice(0, eq).toUpperCase();
      const val = clean(entry.slice(eq + 1));
      if (key === 'TITLE') meta.title = val;
      else if (key === 'ARTIST' && !meta.artist) meta.artist = val;
      else if (key === 'ALBUM') meta.album = val;
      else if (key === 'METADATA_BLOCK_PICTURE' && val && !meta.picture) {
        const raw = Uint8Array.from(atob(val), (c) => c.charCodeAt(0));
        meta.picture = parseFlacPicture(raw, 0) || meta.picture;
      }
    }
  } catch { /* partial comment block */ }
  return meta;
}

function parseFlacPicture(b: Uint8Array, o: number): LocalMeta['picture'] {
  try {
    o += 4; // picture type
    const mimeLen = u32be(b, o); o += 4;
    const mime = ascii(b, o, mimeLen) || 'image/jpeg'; o += mimeLen;
    const descLen = u32be(b, o); o += 4 + descLen + 16; // desc + w/h/depth/colors
    const dataLen = u32be(b, o); o += 4;
    if (dataLen > 0 && o + dataLen <= b.length)
      return { mime, data: b.slice(o, o + dataLen) };
  } catch { /* malformed */ }
  return undefined;
}

export function parseFlac(b: Uint8Array): LocalMeta {
  const meta: LocalMeta = {};
  if (b.length < 8 || ascii(b, 0, 4) !== 'fLaC') return meta;
  let o = 4;
  while (o + 4 <= b.length) {
    const last = (b[o] & 0x80) !== 0;
    const type = b[o] & 0x7f;
    const len = (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
    const body = b.subarray(o + 4, Math.min(b.length, o + 4 + len));
    if (type === 4) Object.assign(meta, parseVorbisComment(body, 0));
    else if (type === 6 && !meta.picture) meta.picture = parseFlacPicture(body, 0);
    o += 4 + len;
    if (last) break;
  }
  return meta;
}

export function parseOgg(b: Uint8Array): LocalMeta {
  // Find the Vorbis comment header (\x03vorbis) in the first pages.
  const needle = [3, 0x76, 0x6f, 0x72, 0x62, 0x69, 0x73]; // \x03vorbis
  outer: for (let i = 0; i + needle.length < b.length; i++) {
    for (let j = 0; j < needle.length; j++) if (b[i + j] !== needle[j]) continue outer;
    return parseVorbisComment(b, i + needle.length);
  }
  return {};
}

/* ---------------- MP4 / M4A atoms ---------------- */
export function parseMp4(b: Uint8Array): LocalMeta {
  const meta: LocalMeta = {};
  const walk = (start: number, end: number, depth: number) => {
    let o = start;
    while (o + 8 <= end && depth < 8) {
      let size = u32be(b, o);
      const type = ascii(b, o + 4, 4);
      let header = 8;
      if (size === 1 && o + 16 <= end) { // 64-bit size (high word ignored: moov < 4GB)
        size = u32be(b, o + 12); header = 16;
      } else if (size === 0) size = end - o;
      if (size < header || o + size > end + header) break;
      const bodyStart = o + header;
      const bodyEnd = Math.min(end, o + size);
      if (['moov', 'udta', 'ilst'].includes(type)) walk(bodyStart, bodyEnd, depth + 1);
      else if (type === 'meta') walk(bodyStart + 4, bodyEnd, depth + 1); // version/flags
      else if (['\u00a9nam', '\u00a9ART', 'aART', '\u00a9alb', 'covr'].includes(type)) {
        // Child 'data' atom: type(4) + locale(4) + payload.
        let p = bodyStart;
        while (p + 8 <= bodyEnd) {
          const dSize = u32be(b, p);
          const dType = ascii(b, p + 4, 4);
          if (dSize < 8 || p + dSize > bodyEnd + 8) break;
          if (dType === 'data' && p + 16 <= bodyEnd) {
            const dataType = u32be(b, p + 8);
            const payload = b.subarray(p + 16, Math.min(bodyEnd, p + dSize));
            if (type === 'covr') {
              meta.picture = {
                mime: dataType === 14 ? 'image/png' : 'image/jpeg',
                data: payload.slice(),
              };
            } else {
              const text = clean(new TextDecoder('utf-8').decode(payload));
              if (type === '\u00a9nam') meta.title = text;
              else if (type === '\u00a9alb') meta.album = text;
              else if (!meta.artist) meta.artist = text;
            }
          }
          p += dSize;
        }
      }
      o += size;
    }
  };
  walk(0, b.length, 0);
  return meta;
}

/* ---------------- WAV INFO ---------------- */
export function parseWav(b: Uint8Array): LocalMeta {
  const meta: LocalMeta = {};
  if (b.length < 12 || ascii(b, 0, 4) !== 'RIFF' || ascii(b, 8, 4) !== 'WAVE') return meta;
  let o = 12;
  while (o + 8 <= b.length) {
    const id = ascii(b, o, 4);
    const size = u32le(b, o + 4);
    const body = b.subarray(o + 8, Math.min(b.length, o + 8 + size));
    if (id === 'LIST' && ascii(body, 0, 4) === 'INFO') {
      let p = 4;
      while (p + 8 <= body.length) {
        const subId = ascii(body, p, 4);
        const subSize = u32le(body, p + 4);
        const text = clean(decodeText(body.subarray(p + 8, p + 8 + subSize), 0));
        if (subId === 'INAM') meta.title = text;
        else if (subId === 'IART') meta.artist = text;
        else if (subId === 'IPRD') meta.album = text;
        p += 8 + subSize + (subSize % 2);
      }
    } else if (id === 'id3 ' || id === 'ID3 ') {
      Object.assign(meta, parseId3v2(body));
    }
    if (id === 'data') break;
    o += 8 + size + (size % 2);
  }
  return meta;
}

/* ---------------- file-level extraction ---------------- */
async function sliceBytes(file: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(start, end).arrayBuffer());
}

async function extractMeta(file: File): Promise<LocalMeta> {
  const ext = (file.name.toLowerCase().split('.').pop() || '');
  try {
    const head = await sliceBytes(file, 0, Math.min(file.size, 4 * 1024 * 1024));
    let meta: LocalMeta = {};
    if (ascii(head, 0, 3) === 'ID3') {
      const tagSize = 10 + (((head[6] & 0x7f) << 21) | ((head[7] & 0x7f) << 14) |
        ((head[8] & 0x7f) << 7) | (head[9] & 0x7f));
      meta = parseId3v2(tagSize > head.length && tagSize < 16 * 1024 * 1024
        ? await sliceBytes(file, 0, tagSize) : head);
    } else if (ascii(head, 0, 4) === 'fLaC') meta = parseFlac(head);
    else if (ascii(head, 0, 4) === 'OggS') meta = parseOgg(head);
    else if (ascii(head, 0, 4) === 'RIFF') meta = parseWav(head);
    else if (['m4a', 'aac', 'mp4'].includes(ext) || ascii(head, 4, 4) === 'ftyp') {
      meta = parseMp4(head);
      if (!meta.title && file.size > head.length) {
        // moov often sits at the end of long recordings.
        const tailSize = Math.min(file.size, 16 * 1024 * 1024);
        meta = { ...parseMp4(await sliceBytes(file, file.size - tailSize, file.size)), ...meta };
      }
    }
    if (!meta.title && file.size > 128) {
      const v1 = parseId3v1(await sliceBytes(file, file.size - 128, file.size));
      meta = { ...v1, ...Object.fromEntries(Object.entries(meta).filter(([, v]) => v)) };
    }
    return meta;
  } catch { return {}; }
}

/** Duration via a throwaway media element (works for every format
    the browser can play; long files report hours fine). */
function probeDuration(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const el = new Audio();
    const done = (v: number) => { URL.revokeObjectURL(url); resolve(v); };
    const timer = setTimeout(() => done(0), 15000);
    el.preload = 'metadata';
    el.onloadedmetadata = () => {
      clearTimeout(timer);
      if (Number.isFinite(el.duration)) done(Math.round(el.duration));
      else { // some webm/ogg report Infinity until seeked
        el.ontimeupdate = () => { el.ontimeupdate = null; done(Math.round(el.duration) || 0); };
        el.currentTime = 1e7;
        setTimeout(() => done(0), 4000);
      }
    };
    el.onerror = () => { clearTimeout(timer); done(-1); };
    el.src = url;
  });
}

async function pictureDataUrl(pic?: LocalMeta['picture']): Promise<string> {
  if (!pic?.data.length) return '';
  try {
    // Downscale big embedded covers so library rows stay light.
    if (typeof createImageBitmap === 'function') {
      const bmp = await createImageBitmap(new Blob([pic.data as BlobPart], { type: pic.mime }));
      try {
        const scale = Math.min(1, 600 / Math.max(bmp.width, bmp.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(bmp.width * scale));
        canvas.height = Math.max(1, Math.round(bmp.height * scale));
        canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.85);
      } finally {
        bmp.close(); // GPU/bitmap memory is not GC-managed on phones
      }
    }
  } catch { /* fall through to raw */ }
  if (pic.data.length > 1024 * 1024) return '';
  let bin = '';
  for (let i = 0; i < pic.data.length; i += 0x8000)
    bin += String.fromCharCode(...pic.data.subarray(i, i + 0x8000));
  return `data:${pic.mime};base64,${btoa(bin)}`;
}

/** Copy a picker File into an owned Blob in bounded slices: peak
 *  heap is one chunk, never file.arrayBuffer() whole-file (a 500MB
 *  rain recording must not allocate 500MB). Each chunk is composed
 *  into the Blob (disk-backed) and released before the next read.
 *  Still materialises the bytes, so the Android content-provider
 *  dead-File failure cannot recur. */
export const IMPORT_CHUNK_BYTES = 4 * 1024 * 1024;
export async function materialiseBlob(
  file: Blob, mime: string, chunkBytes = IMPORT_CHUNK_BYTES,
): Promise<Blob> {
  let blob = new Blob([], { type: mime });
  for (let o = 0; o < file.size; o += chunkBytes) {
    const chunk = await file.slice(o, Math.min(file.size, o + chunkBytes)).arrayBuffer();
    blob = new Blob([blob, chunk], { type: mime });
  }
  return blob;
}

export interface LocalImportResult {
  added: Track[];
  failed: { name: string; error: string }[];
}

/** Import audio files into IndexedDB. Sequential (long files are
    big); re-importing the same file replaces it in place. */
export async function importAudioFiles(
  files: File[],
  onProgress?: (done: number, total: number, name: string) => void,
): Promise<LocalImportResult> {
  const added: Track[] = [];
  const failed: LocalImportResult['failed'] = [];
  try { await navigator.storage?.persist?.(); } catch { /* best effort */ }
  let done = 0;
  for (const file of files) {
    onProgress?.(done, files.length, file.name);
    try {
      if (!isAudioFile(file.name, file.type)) throw new Error('not-audio');
      if (!file.size) throw new Error('empty');
      const mime = mimeForFile(file.name, file.type);
      // Materialise the bytes into a fresh Blob with a canonical
      // type. Storing the picker's File object itself in IndexedDB
      // is the classic Android failure: after the session ends the
      // retrieved blob can be unreadable (content-provider backed),
      // so the track lists fine but never plays. A copied Blob is
      // owned by IndexedDB and stays readable offline.
      const blob = await materialiseBlob(file, mime);
      const [meta, probed] = await Promise.all([extractMeta(file), probeDuration(blob)]);
      // FLAC on a phone without native FLAC (Galaxy S10e): the probe
      // refuses it, but playback transcodes via WASM — never reject.
      // Duration comes from the STREAMINFO block instead.
      let duration = Math.max(0, probed);
      if (probed < 0) {
        if (!isFlacFile(file.name, mime)) throw new Error('unsupported');
        const head = new Uint8Array(await blob.slice(0, 4096).arrayBuffer());
        duration = parseFlacStreamInfo(head)?.duration || 0;
      }
      const fromName = filenameMeta(file.name);
      const id = localTrackId(file.name, file.size, file.lastModified);
      const existing = await db.localFiles.get(id).catch(() => undefined);
      const track: Track = {
        id, source: 'local', sourceId: id.slice('local:'.length),
        title: meta.title || fromName.title,
        artist: meta.artist || fromName.artist || '',
        album: meta.album,
        cover: await pictureDataUrl(meta.picture) || existing?.track.cover || '',
        duration, explicit: 'unknown',
        loop: existing?.track.loop,
        fileName: file.name, size: file.size,
      };
      const row: LocalFileRow = {
        id, track, blob, size: file.size,
        fileName: file.name, mime, at: existing?.at || Date.now(),
      };
      await db.localFiles.put(row);
      revokeLocalUrl(id);
      added.push(track);
    } catch (e) {
      failed.push({
        name: file.name,
        error: e instanceof Error && /quota/i.test(e.name + e.message) ? 'quota' : 'failed',
      });
    }
    done++;
    onProgress?.(done, files.length, file.name);
  }
  return { added, failed };
}

export async function listLocalTracks(): Promise<Track[]> {
  const rows = await db.localFiles.orderBy('at').reverse().toArray().catch(() => []);
  return rows.map((r) => r.track);
}

export async function localFilesSize(): Promise<number> {
  let total = 0;
  await db.localFiles.each((r) => { total += r.size || r.blob?.size || 0; }).catch(() => {});
  return total;
}

const localUrls = new Map<string, string>();
export async function localObjectUrlFor(trackId: string, fresh = false, forceTranscode = false): Promise<string | null> {
  if (!trackId.startsWith('local:')) return null;
  if (fresh) revokeLocalUrl(trackId);
  const cached = localUrls.get(trackId);
  if (cached) return cached;
  const row = await db.localFiles.get(trackId).catch(() => undefined);
  if (!row?.blob?.size) return null;
  // FLAC the phone cannot decode natively: hand the player the cached
  // WAV transcode, creating it (WASM decode) on first play.
  if (isFlacFile(row.fileName || row.track?.fileName || '', row.mime) && (forceTranscode || !nativeFlacSupported())) {
    let playBlob = row.playBlob?.size ? row.playBlob : undefined;
    if (!playBlob) {
      playBlob = await transcodeFlacToWav(row.blob).catch(() => undefined);
      if (playBlob) {
        const freshRow = await db.localFiles.get(trackId).catch(() => undefined);
        if (freshRow) await db.localFiles.put({ ...freshRow, playBlob }).catch(() => {});
      }
    }
    if (playBlob) {
      const url = URL.createObjectURL(playBlob);
      localUrls.set(trackId, url);
      return url;
    }
    // Transcode failed: fall through and let the media element try.
  }
  // Rows imported before the materialise fix may carry '' /
  // octet-stream types: re-wrap with the canonical MIME so the
  // phone's media element accepts them without a re-import.
  const mime = mimeForFile(row.fileName || row.track?.fileName || '', row.mime || row.blob.type);
  const blob = row.blob.type === mime ? row.blob : new Blob([row.blob], { type: mime });
  // Verify the stored bytes are actually readable (dead content-
  // provider File blobs report a size but throw on read).
  try { await blob.slice(0, 1).arrayBuffer(); } catch { return null; }
  const url = URL.createObjectURL(blob);
  localUrls.set(trackId, url);
  return url;
}
export function revokeLocalUrl(trackId: string): void {
  const url = localUrls.get(trackId);
  if (url) { URL.revokeObjectURL(url); localUrls.delete(trackId); }
}

/** Apply a track edit (rename / loop) everywhere it is referenced:
    the file row, playlists, favorites and history. */
export async function updateLocalTrack(track: Track): Promise<void> {
  const row = await db.localFiles.get(track.id).catch(() => undefined);
  if (row) await db.localFiles.put({ ...row, track });
  const pls = await db.playlists.toArray();
  for (const pl of pls) {
    if (pl.tracks.some((t) => t.id === track.id))
      await db.playlists.put({ ...pl, tracks: pl.tracks.map((t) => (t.id === track.id ? track : t)) });
  }
  const fav = await db.favorites.get(track.id).catch(() => undefined);
  if (fav) await db.favorites.put({ ...fav, track });
  const hist = await db.history.get(track.id).catch(() => undefined);
  if (hist) await db.history.put({ ...hist, track });
}

/** Delete the file and every reference to it. */
export async function deleteLocalTrack(trackId: string): Promise<void> {
  revokeLocalUrl(trackId);
  await db.localFiles.delete(trackId);
  const pls = await db.playlists.toArray();
  for (const pl of pls) {
    if (pl.tracks.some((t) => t.id === trackId))
      await db.playlists.put({ ...pl, tracks: pl.tracks.filter((t) => t.id !== trackId) });
  }
  await db.favorites.delete(trackId).catch(() => {});
  await db.history.delete(trackId).catch(() => {});
}
