// Real client-side lyric alignment (forced-alignment-lite).
//
// Research summary (docs/LYRICS_ALIGN.md): WhisperX (wav2vec2 CTC),
// Montreal Forced Aligner (Kaldi GMM-HMM) and aeneas (MFCC+DTW) all need
// server-class models/binaries — none run free inside a PWA/Vercel
// function. What DOES run on-device, and what this engine does:
//   1. Decode the actual stream (96kbps variant) with WebAudio.
//   2. Frame analysis (25ms hop): FFT vocal-band (300–3400Hz) energy of
//      the stereo centre channel (lead vocals sit centre), spectral
//      flux novelty (onsets), centre-vs-side ratio.
//   3. Global calibration: search offset (-2.5..+2.5s) x scale
//      (0.985/1/1.015) maximising onset novelty at LRCLIB line starts
//      + vocal activity inside lines, penalising large offsets.
//   4. Local DTW warp: dynamic programming over per-line shifts
//      (±0.8s) with onset reward + smoothness penalty, monotonic.
//   5. Word starts: same DP inside each line (±0.45s around estimate).
//   6. Calibration cached per track in localStorage.
// Honest limits: this snaps timings to vocal onsets; it is not phoneme
// forced alignment and cannot fix wrong lyrics. Low confidence = keep
// LRCLIB timings untouched rather than guess.
import type { LyricLine } from './lyrics';
import { fetchWithTimeout } from './timeout';

export interface AudioFeatures {
  hop: number; // seconds per frame
  novelty: Float32Array; // onset strength 0..1
  activity: Float32Array; // vocal-band centre activity 0..1
  duration: number;
}

export interface AlignResult {
  lines: LyricLine[];
  offset: number; // seconds added to LRCLIB times (negative = earlier)
  scale: number;
  confidence: number; // 0..1
  applied: boolean;
  meanAbsShift: number;
}

// ---------- FFT (iterative Cooley-Tukey, power-of-two) ----------
function fftMag(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cwr = 1, cwi = 0;
      for (let k = 0; k < len / 2; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + len / 2] * cwr - im[i + k + len / 2] * cwi;
        const vi = re[i + k + len / 2] * cwi + im[i + k + len / 2] * cwr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + len / 2] = ur - vr; im[i + k + len / 2] = ui - vi;
        const nwr = cwr * wr - cwi * wi;
        cwi = cwr * wi + cwi * wr; cwr = nwr;
      }
    }
  }
}

function normalize(a: Float32Array): Float32Array {
  const sorted = Float32Array.from(a).sort();
  const p95 = sorted[Math.floor(sorted.length * 0.95)] || 1;
  const out = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) out[i] = Math.min(1, a[i] / (p95 || 1));
  return out;
}

/**
 * Streaming frame analysis. PCM arrives in bounded chunks (ring
 * buffer of a few thousand samples); only per-frame features
 * (~40/s, two Float32Arrays) accumulate. Peak PCM memory is the
 * ring + one incoming chunk, never the whole song — the old path
 * held the compressed buffer + AudioBuffer + two full channel
 * copies + the worker's copies at once.
 */
export class PcmFeatureStream {
  private readonly hop: number;
  private readonly win: number;
  private readonly hopSec = 0.025;
  private readonly cap = 1 << 15;
  private readonly ringL = new Float32Array(1 << 15);
  private readonly ringR = new Float32Array(1 << 15);
  private total = 0; // samples received
  private nextFrame = 0; // absolute sample index of next frame start
  private readonly noveltyRaw: number[] = [];
  private readonly activityRaw: number[] = [];
  private prevSpec: Float32Array | null = null;
  private prevEnergy = 0;
  private readonly re: Float32Array;
  private readonly im: Float32Array;
  private readonly hann: Float32Array;
  private readonly loBin: number;
  private readonly hiBin: number;

  private readonly sampleRate: number;
  constructor(sampleRate: number) {
    this.sampleRate = sampleRate;
    this.hop = Math.max(1, Math.round(sampleRate * this.hopSec));
    this.win = sampleRate <= 12000 ? 512 : 1024;
    this.re = new Float32Array(this.win);
    this.im = new Float32Array(this.win);
    this.hann = new Float32Array(this.win);
    for (let i = 0; i < this.win; i++) this.hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (this.win - 1)));
    const binHz = sampleRate / this.win;
    this.loBin = Math.max(1, Math.floor(300 / binHz));
    this.hiBin = Math.min(this.win / 2 - 1, Math.ceil(3400 / binHz));
  }

  /** Samples of PCM currently retained (ring occupancy bound). */
  get retainedSamples(): number { return Math.min(this.total - this.nextFrame, this.cap); }

  push(left: Float32Array, right: Float32Array = left): void {
    let offset = 0;
    while (offset < left.length) {
      const room = this.cap - (this.total - this.nextFrame);
      const n = Math.min(left.length - offset, Math.max(1, room));
      for (let i = 0; i < n; i++) {
        const at = (this.total + i) % this.cap;
        this.ringL[at] = left[offset + i];
        this.ringR[at] = right[offset + i] ?? left[offset + i];
      }
      this.total += n;
      offset += n;
      this.emitFrames();
    }
  }

  private emitFrames(): void {
    while (this.nextFrame + this.win <= this.total) {
      const start = this.nextFrame;
      let sideEnergy = 0;
      for (let i = 0; i < this.win; i++) {
        const at = (start + i) % this.cap;
        const l = this.ringL[at], r = this.ringR[at];
        this.re[i] = ((l + r) / 2) * this.hann[i]; // centre = lead vocal
        this.im[i] = 0;
        const side = (l - r) / 2;
        sideEnergy += side * side;
      }
      fftMag(this.re, this.im);
      const spec = new Float32Array(this.hiBin - this.loBin + 1);
      let band = 0, flux = 0;
      for (let b = this.loBin; b <= this.hiBin; b++) {
        const mag = Math.hypot(this.re[b], this.im[b]) / this.win;
        spec[b - this.loBin] = mag;
        band += mag;
        if (this.prevSpec) flux += Math.max(0, mag - this.prevSpec[b - this.loBin]);
      }
      const centreRatio = band / (band + Math.sqrt(sideEnergy / this.win) * 8 + 1e-9);
      this.activityRaw.push(band * (0.35 + 0.65 * centreRatio));
      this.noveltyRaw.push(flux * (0.4 + 0.6 * centreRatio) + Math.max(0, band - this.prevEnergy) * 0.5);
      this.prevSpec = spec;
      this.prevEnergy = band;
      this.nextFrame += this.hop;
    }
  }

  finish(): AudioFeatures {
    const activity = Float32Array.from(this.activityRaw);
    const smooth = new Float32Array(activity.length);
    for (let f = 0; f < activity.length; f++) {
      let sum = 0, c = 0;
      for (let k = -2; k <= 2; k++) {
        const j = f + k;
        if (j >= 0 && j < activity.length) { sum += activity[j]; c++; }
      }
      smooth[f] = sum / c;
    }
    return {
      hop: this.hopSec,
      novelty: normalize(Float32Array.from(this.noveltyRaw)),
      activity: normalize(smooth),
      duration: this.total / this.sampleRate,
    };
  }
}

/** Frame analysis of decoded PCM. Pure — unit-testable in Node.
 *  Feeds the streaming analyser in slices; no channel copies. */
export function analyzePcm(channels: Float32Array[], sampleRate: number): AudioFeatures {
  const stream = new PcmFeatureStream(sampleRate);
  const left = channels[0] ?? new Float32Array(0);
  const right = channels[1] ?? left;
  const SLICE = sampleRate * 2;
  for (let o = 0; o < left.length; o += SLICE) {
    stream.push(left.subarray(o, o + SLICE), right.subarray(o, o + SLICE));
  }
  return stream.finish();
}

const at = (a: Float32Array, hop: number, t: number): number => {
  const i = Math.round(t / hop);
  return i >= 0 && i < a.length ? a[i] : 0;
};
const peakNear = (a: Float32Array, hop: number, t: number, r = 0.06): number => {
  let m = 0;
  for (let dt = -r; dt <= r; dt += hop) m = Math.max(m, at(a, hop, t + dt));
  return m;
};

function globalScore(lines: LyricLine[], f: AudioFeatures, offset: number, scale: number): number {
  let score = 0;
  for (const l of lines) {
    if (l.time < 0 || !l.text) continue;
    const t = l.time * scale + offset;
    score += 2.2 * peakNear(f.novelty, f.hop, t);
    // Vocal activity just after the line start, quiet just before it.
    score += 0.9 * at(f.activity, f.hop, t + 0.18);
    score -= 0.35 * at(f.activity, f.hop, t - 0.35);
  }
  return score / Math.max(1, lines.length) - Math.abs(offset) * 0.16;
}

/** DTW/DP warp: choose a shift per item maximising onset reward. */
function warpTimes(
  times: number[], maxShift: number, step: number,
  reward: (t: number) => number, smoothPenalty: number,
): number[] {
  const shifts: number[] = [];
  for (let s = -maxShift; s <= maxShift + 1e-9; s += step) shifts.push(Number(s.toFixed(3)));
  const n = times.length, m = shifts.length;
  if (!n) return [];
  const dp: Float64Array[] = [];
  const back: Int16Array[] = [];
  for (let i = 0; i < n; i++) {
    dp.push(new Float64Array(m).fill(-Infinity));
    back.push(new Int16Array(m).fill(-1));
    for (let j = 0; j < m; j++) {
      const t = times[i] + shifts[j];
      const local = reward(t) - Math.abs(shifts[j]) * 0.35;
      if (i === 0) { dp[i][j] = local; continue; }
      for (let k = 0; k < m; k++) {
        const prevT = times[i - 1] + shifts[k];
        if (t <= prevT + 0.12) continue; // monotonic, min gap
        const v = dp[i - 1][k] + local - Math.abs(shifts[j] - shifts[k]) * smoothPenalty;
        if (v > dp[i][j]) { dp[i][j] = v; back[i][j] = k; }
      }
    }
  }
  let best = 0;
  for (let j = 1; j < m; j++) if (dp[n - 1][j] > dp[n - 1][best]) best = j;
  const chosen = new Array<number>(n);
  for (let i = n - 1; i >= 0; i--) {
    chosen[i] = times[i] + shifts[best];
    best = back[i][best] >= 0 ? back[i][best] : best;
  }
  return chosen;
}

/** Align LRCLIB lines to decoded-audio features. Pure. */
export function alignLines(input: LyricLine[], f: AudioFeatures): AlignResult {
  const lines: LyricLine[] = input.map((l) => ({
    ...l,
    words: l.words?.map((w) => ({ ...w })),
  }));
  const synced = lines.filter((l) => l.time >= 0 && l.text);
  if (synced.length < 4 || f.duration < 20) {
    return { lines, offset: 0, scale: 1, confidence: 0, applied: false, meanAbsShift: 0 };
  }
  // 1) Global offset x scale search.
  let best = { offset: 0, scale: 1, score: -Infinity };
  const scores: number[] = [];
  for (const scale of [0.985, 0.9925, 1, 1.0075, 1.015]) {
    for (let offset = -2.5; offset <= 2.5; offset += 0.025) {
      const s = globalScore(synced, f, offset, scale);
      scores.push(s);
      if (s > best.score) best = { offset, scale, score: s };
    }
  }
  for (let offset = best.offset - 0.025; offset <= best.offset + 0.025; offset += 0.005) {
    const s = globalScore(synced, f, offset, best.scale);
    if (s > best.score) best = { offset, scale: best.scale, score: s };
  }
  scores.sort((a, b) => a - b);
  const median = scores[Math.floor(scores.length / 2)];
  const zeroScore = globalScore(synced, f, 0, 1);
  const confidence = Math.max(0, Math.min(1,
    (best.score - median) / (Math.abs(median) + 0.35)));
  // Only trust a calibration that clearly beats doing nothing, or a
  // near-zero offset (already synced — local warp still helps words).
  const applied = confidence > 0.11 && best.score >= zeroScore - 0.01;
  if (!applied) {
    return { lines, offset: best.offset, scale: best.scale, confidence, applied: false, meanAbsShift: 0 };
  }
  // 2) Apply global, then DTW local warp per line.
  const base = synced.map((l) => l.time * best.scale + best.offset);
  const warped = warpTimes(base, 0.9, 0.025,
    (t) => 2.7 * peakNear(f.novelty, f.hop, t, 0.045) + 1.0 * at(f.activity, f.hop, t + 0.14) - 0.35 * at(f.activity, f.hop, t - 0.22),
    0.9);
  let shiftSum = 0;
  synced.forEach((l, i) => {
    // Flux peaks lag the true vocal attack by ~150ms on soft onsets.
    warped[i] -= 0.19;
    const delta = warped[i] - l.time;
    shiftSum += Math.abs(delta);
    l.time = Math.max(0, warped[i]);
    if (l.end) l.end = Math.max(l.time + 0.3, l.end * best.scale + best.offset);
    l.aligned = true;
    // 3) Word starts inside the line (skip exact Enhanced-LRC words:
    //    shift them by the line delta only).
    if (l.words?.length) {
      if (l.words.some((w) => w.exact)) {
        l.words.forEach((w) => { w.start = Math.max(0, w.start + delta); w.end += delta; });
      } else {
        const starts = warpTimes(
          l.words.map((w) => w.start + delta), 0.55, 0.025,
          (t) => 2.5 * peakNear(f.novelty, f.hop, t, 0.035) + 0.65 * at(f.activity, f.hop, t + 0.1),
          1.15);
        l.words.forEach((w, j) => {
          w.start = Math.max(l.time, starts[j]);
          const next = starts[j + 1];
          w.end = next != null && next > w.start ? next : Math.max(w.start + 0.15, (l.end ?? w.start + 0.4));
        });
      }
    }
  });
  return {
    lines, offset: best.offset, scale: best.scale, confidence,
    applied: true, meanAbsShift: shiftSum / synced.length,
  };
}

// ---------- Browser wrapper: fetch + decode + worker + cache ----------
const CACHE_KEY = 'mj-lyrics-align-v2';

interface CachedAlign { offset: number; scale: number; times: number[]; wordStarts: number[][] }

function readCache(trackId: string): CachedAlign | null {
  try {
    const all = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
    return all[trackId] ?? null;
  } catch { return null; }
}
function writeCache(trackId: string, lines: LyricLine[], r: AlignResult): void {
  try {
    const all = JSON.parse(localStorage.getItem(CACHE_KEY) || '{}');
    const synced = lines.filter((l) => l.time >= 0);
    all[trackId] = {
      offset: r.offset, scale: r.scale,
      times: synced.map((l) => Number(l.time.toFixed(3))),
      wordStarts: synced.map((l) => (l.words ?? []).map((w) => Number(w.start.toFixed(3)))),
    } satisfies CachedAlign;
    const keys = Object.keys(all);
    if (keys.length > 60) delete all[keys[0]];
    localStorage.setItem(CACHE_KEY, JSON.stringify(all));
  } catch { /* storage full/blocked: alignment still applies this session */ }
}

function applyCache(lines: LyricLine[], c: CachedAlign): LyricLine[] | null {
  const syncedIdx = lines.map((l, i) => (l.time >= 0 ? i : -1)).filter((i) => i >= 0);
  if (syncedIdx.length !== c.times.length) return null;
  const out = lines.map((l) => ({ ...l, words: l.words?.map((w) => ({ ...w })) }));
  syncedIdx.forEach((li, k) => {
    const delta = c.times[k] - out[li].time;
    out[li].time = c.times[k];
    if (out[li].end) out[li].end += delta;
    out[li].aligned = true;
    out[li].words?.forEach((w, j) => {
      const s = c.wordStarts[k]?.[j];
      if (s != null) { w.end += s - w.start; w.start = s; }
    });
  });
  return out;
}

/**
 * Align lyrics for a track against its stream. Returns aligned lines,
 * or null when alignment is unavailable/low-confidence (keep originals).
 * Uses the 96kbps Saavn variant when possible: same timing, 3x faster.
 */
const ALIGN_MAX_COMPRESSED = 16 * 1024 * 1024;
const ALIGN_MAX_SECONDS = 15 * 60;

/** Stream the compressed audio with a hard cap, filling one
 *  preallocated buffer when Content-Length is known (no chunk list
 *  + merge copy). Compressed 96kbps is ~3MB; PCM is the big one. */
async function fetchCapped(url: string): Promise<ArrayBuffer | null> {
  const res = await fetchWithTimeout(url, {}, 30_000).catch(() => null);
  if (!res?.ok) return null;
  const declared = Number(res.headers.get('content-length')) || 0;
  if (declared > ALIGN_MAX_COMPRESSED) return null;
  if (!res.body?.getReader) {
    const buf = await res.arrayBuffer().catch(() => null);
    return buf && buf.byteLength <= ALIGN_MAX_COMPRESSED ? buf : null;
  }
  const reader = res.body.getReader();
  if (declared > 0) {
    const out = new Uint8Array(declared);
    let filled = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      if (filled + value.byteLength > declared) { await reader.cancel().catch(() => {}); return null; }
      out.set(value, filled);
      filled += value.byteLength;
    }
    return filled === declared ? out.buffer : out.buffer.slice(0, filled);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > ALIGN_MAX_COMPRESSED) { await reader.cancel().catch(() => {}); return null; }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.byteLength; }
  return out.buffer;
}

export async function alignLyricsForTrack(
  trackId: string, streamUrl: string, lines: LyricLine[],
): Promise<LyricLine[] | null> {
  const cached = readCache(trackId);
  if (cached) {
    const hit = applyCache(lines, cached);
    if (hit) return hit;
  }
  if (!streamUrl) return null;
  const url = streamUrl.replace(/_(320|160)\.mp4/, '_96.mp4');
  const buf = await fetchCapped(url);
  if (!buf || buf.byteLength < 100_000) return null;
  // Decode at 11025Hz: vocal band is 300-3400Hz, so this halves PCM
  // memory vs 22050 with no feature loss. decodeAudioData itself
  // still materialises one AudioBuffer (browser API limit) — but we
  // no longer copy both channels whole, nor ship them whole to the
  // worker: 5s segments are transferred one at a time with ack
  // backpressure, and the worker retains only features.
  const ctx = new OfflineAudioContext(2, 1, 11025);
  const decoded = await ctx.decodeAudioData(buf).catch(() => null);
  if (!decoded || decoded.duration > ALIGN_MAX_SECONDS) return null;
  const left = decoded.getChannelData(0);
  const right = decoded.numberOfChannels > 1 ? decoded.getChannelData(1) : left;
  const segment = decoded.sampleRate * 5;

  const runInline = (): AlignResult | null => {
    try {
      const stream = new PcmFeatureStream(decoded.sampleRate);
      for (let o = 0; o < left.length; o += segment) {
        stream.push(left.subarray(o, o + segment), right.subarray(o, o + segment));
      }
      return alignLines(lines, stream.finish());
    } catch { return null; }
  };

  const result = await new Promise<AlignResult | null>((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./align.worker.ts', import.meta.url), { type: 'module' });
    } catch { resolve(runInline()); return; }
    const timer = setTimeout(() => { worker.terminate(); resolve(null); }, 60_000);
    let offset = 0;
    const sendNext = () => {
      if (offset >= left.length) { worker.postMessage({ type: 'finish' }); return; }
      const l = left.slice(offset, offset + segment);
      const r = right === left ? l : right.slice(offset, offset + segment);
      offset += segment;
      worker.postMessage(
        { type: 'chunk', left: l, right: r },
        r === l ? [l.buffer] : [l.buffer, r.buffer],
      );
    };
    worker.onmessage = (e: MessageEvent<{ type?: string } & AlignResult>) => {
      if (e.data?.type === 'ack') { sendNext(); return; }
      clearTimeout(timer); worker.terminate(); resolve(e.data);
    };
    worker.onerror = () => { clearTimeout(timer); worker.terminate(); resolve(runInline()); };
    worker.postMessage({ type: 'start', sampleRate: decoded.sampleRate, lines });
    sendNext();
  });
  if (!result?.applied) return null;
  writeCache(trackId, result.lines, result);
  return result.lines;
}
