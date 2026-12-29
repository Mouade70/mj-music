// FLAC playback fallback for phones whose media element cannot decode
// FLAC (reported: Samsung Galaxy S10e — the file imported but never
// played, and the import probe rejected it outright). The file is
// decoded on-device with a WASM libFLAC build
// (@wasm-audio-decoders/flac, MIT, lazy-loaded so it costs nothing
// until a FLAC actually needs it) and transcoded to 16-bit WAV, which
// every phone plays. The transcoded blob is cached in IndexedDB next
// to the original (see local.ts), so only the first play pays.

export function isFlacFile(name = '', mime = ''): boolean {
  return /\.flac$/i.test(name) || /audio\/(x-)?flac/i.test(mime);
}

/** Does this browser's media element decode FLAC natively? */
export function nativeFlacSupported(): boolean {
  try {
    if (typeof Audio === 'undefined') return false;
    const el = new Audio();
    return !!(el.canPlayType('audio/flac') || el.canPlayType('audio/ogg; codecs=flac'));
  } catch { return false; }
}

export interface FlacStreamInfo { sampleRate: number; channels: number; bitsPerSample: number; totalSamples: number; duration: number }

/** Parse the STREAMINFO block (first metadata block) — gives duration
 *  without decoding, for import on phones that cannot probe FLAC. */
export function parseFlacStreamInfo(b: Uint8Array): FlacStreamInfo | null {
  if (b.length < 42 || String.fromCharCode(...b.subarray(0, 4)) !== 'fLaC') return null;
  if ((b[4] & 0x7f) !== 0) return null; // STREAMINFO must be first
  const o = 8; // block body
  const sampleRate = (b[o + 10] << 12) | (b[o + 11] << 4) | (b[o + 12] >> 4);
  const channels = ((b[o + 12] >> 1) & 0x7) + 1;
  const bitsPerSample = (((b[o + 12] & 1) << 4) | (b[o + 13] >> 4)) + 1;
  const totalSamples = ((b[o + 13] & 0xf) * 2 ** 32)
    + ((b[o + 14] << 24) | (b[o + 15] << 16) | (b[o + 16] << 8) | b[o + 17]);
  if (!sampleRate) return null;
  return {
    sampleRate, channels, bitsPerSample, totalSamples,
    duration: totalSamples ? Math.round(totalSamples / sampleRate) : 0,
  };
}

/** Interleave Float32 channels to 16-bit PCM, decimating hi-res rates
 *  (96/192k -> 48k, 88.2k -> 44.1k) so a phone is not handed a
 *  100MB+ WAV. `phase` carries decimation alignment across chunks. */
export function pcm16Chunk(
  channelData: Float32Array[], step: number, phase: number,
): { pcm: Int16Array; phase: number } {
  const channels = Math.min(2, channelData.length);
  const frames = channelData[0]?.length || 0;
  const outFrames = Math.max(0, Math.ceil((frames - phase) / step));
  const pcm = new Int16Array(outFrames * channels);
  let w = 0;
  for (let i = phase; i < frames; i += step) {
    for (let c = 0; c < channels; c++) {
      const v = Math.max(-1, Math.min(1, channelData[c][i] || 0));
      pcm[w++] = Math.round(v * 32767);
    }
  }
  const nextPhase = frames > phase ? (step - ((frames - phase) % step)) % step : phase - frames;
  return { pcm, phase: nextPhase };
}

export function decimationStep(sampleRate: number): number {
  if (sampleRate > 48000 && sampleRate % 48000 === 0) return sampleRate / 48000;
  if (sampleRate === 88200) return 2;
  return 1;
}

/** Wrap 16-bit PCM parts in a WAV container. Pure + tested. */
export function wavHeader(dataBytes: number, sampleRate: number, channels: number): ArrayBuffer {
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const ascii = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ascii(0, 'RIFF'); v.setUint32(4, 36 + dataBytes, true); ascii(8, 'WAVE');
  ascii(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true);
  v.setUint16(22, channels, true); v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * channels * 2, true); v.setUint16(32, channels * 2, true);
  v.setUint16(34, 16, true); ascii(36, 'data'); v.setUint32(40, dataBytes, true);
  return header;
}
export function wavBlob(parts: Int16Array[], sampleRate: number, channels: number): Blob {
  const dataBytes = parts.reduce((n, p) => n + p.byteLength, 0);
  return new Blob([wavHeader(dataBytes, sampleRate, channels),
    ...parts.map((p) => p.buffer.slice(p.byteOffset, p.byteOffset + p.byteLength) as ArrayBuffer)],
  { type: 'audio/wav' });
}
export const WAV_FLUSH_BYTES = 4 * 1024 * 1024;
export const FLAC_MAX_INPUT_BYTES = 250 * 1024 * 1024;
export const FLAC_MAX_OUTPUT_BYTES = 350 * 1024 * 1024;
export const FLAC_MAX_SECONDS = 30 * 60;
/** Streaming WAV sink: PCM flushes out of JS heap (OPFS seekable file,
 *  else incremental disk-backed Blob composition). Retained PCM is
 *  bounded by one flush buffer however long the FLAC is. */
export class StreamingWavWriter {
  private pending: Int16Array[] = []; private pendingBytes = 0;
  private blob: Blob | null = null;
  private opfs: { writable: any; handle: any; name: string } | null = null;
  dataBytes = 0;
  get retainedBytes() { return this.pendingBytes; }
  static async create(): Promise<StreamingWavWriter> {
    const w = new StreamingWavWriter();
    try {
      const root = await (navigator as any).storage?.getDirectory?.();
      if (root) {
        const name = `mj-flac-${Date.now()}-${Math.random().toString(36).slice(2)}.wav`;
        const handle = await root.getFileHandle(name, { create: true });
        const writable = await handle.createWritable();
        await writable.write(new Uint8Array(44));
        w.opfs = { writable, handle, name };
      }
    } catch { w.opfs = null; }
    if (!w.opfs) w.blob = new Blob([], { type: 'audio/wav' });
    return w;
  }
  async write(pcm: Int16Array): Promise<void> {
    if (!pcm.length) return;
    if (this.dataBytes + pcm.byteLength > FLAC_MAX_OUTPUT_BYTES)
      throw new Error('flac-too-large');
    this.pending.push(pcm); this.pendingBytes += pcm.byteLength;
    this.dataBytes += pcm.byteLength;
    if (this.pendingBytes >= WAV_FLUSH_BYTES) await this.flush();
  }
  private async flush(): Promise<void> {
    if (!this.pending.length) return;
    const parts = this.pending; this.pending = []; this.pendingBytes = 0;
    if (this.opfs) { for (const p of parts) await this.opfs.writable.write(p.buffer as ArrayBuffer); }
    else this.blob = new Blob([this.blob!, ...parts.map((p) => p.buffer as ArrayBuffer)], { type: 'audio/wav' });
  }
  async finish(sampleRate: number, channels: number): Promise<Blob> {
    await this.flush();
    const header = wavHeader(this.dataBytes, sampleRate, channels);
    if (this.opfs) {
      const { writable, handle, name } = this.opfs; this.opfs = null;
      try {
        await writable.write({ type: 'write', position: 0, data: header });
        await writable.close();
        const file = await handle.getFile();
        // Blob composition references the file bytes; no whole-WAV
        // ArrayBuffer copy is materialised in JS heap.
        const owned = new Blob([file], { type: 'audio/wav' });
        try { const root = await (navigator as any).storage.getDirectory(); await root.removeEntry(name); } catch { /* temp */ }
        return owned;
      } catch (e) {
        try { await writable.abort(); } catch { /* gone */ }
        try { const root = await (navigator as any).storage.getDirectory(); await root.removeEntry(name); } catch { /* temp */ }
        throw e;
      }
    }
    return new Blob([header, this.blob!], { type: 'audio/wav' });
  }
  async abort(): Promise<void> {
    this.pending = []; this.pendingBytes = 0; this.blob = null;
    if (this.opfs) { try { await this.opfs.writable.abort(); } catch { /* gone */ } this.opfs = null; }
  }
}

/** Decode a FLAC blob to a playable WAV blob, streaming the input in
 *  chunks so peak memory stays bounded on a phone. */
export async function transcodeFlacToWav(blob: Blob): Promise<Blob> {
  if (blob.size > FLAC_MAX_INPUT_BYTES) throw new Error('flac-too-large');
  const { FLACDecoder } = await import('@wasm-audio-decoders/flac');
  const decoder = new FLACDecoder();
  const writer = await StreamingWavWriter.create();
  try {
    await decoder.ready;
    let sampleRate = 0; let channels = 0; let step = 1; let phase = 0; let frames = 0;
    const consume = async (decoded: { channelData: Float32Array[]; sampleRate: number }) => {
      if (!decoded.channelData.length || !decoded.channelData[0]?.length) return;
      if (!sampleRate) {
        sampleRate = decoded.sampleRate;
        channels = Math.min(2, decoded.channelData.length);
        step = decimationStep(sampleRate);
      }
      const out = pcm16Chunk(decoded.channelData, step, phase);
      phase = out.phase;
      if (out.pcm.length) {
        frames += out.pcm.length / channels;
        if (frames / (sampleRate / step) > FLAC_MAX_SECONDS) throw new Error('flac-too-large');
        await writer.write(out.pcm);
      }
    };
    const CHUNK = 512 * 1024;
    for (let o = 0; o < blob.size; o += CHUNK) {
      const bytes = new Uint8Array(await blob.slice(o, o + CHUNK).arrayBuffer());
      await consume(await decoder.decode(bytes));
    }
    await consume(await decoder.flush());
    if (!sampleRate || !frames) throw new Error('flac-decode-empty');
    return await writer.finish(Math.round(sampleRate / step), channels);
  } catch (e) { await writer.abort(); throw e; }
  finally {
    try { decoder.free(); } catch { /* already freed */ }
  }
}
