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

/** Frame analysis of decoded PCM. Pure — unit-testable in Node. */
export function analyzePcm(channels: Float32Array[], sampleRate: number): AudioFeatures {
  const len = channels[0]?.length ?? 0;
  const hopSec = 0.025;
  const hop = Math.max(1, Math.round(sampleRate * hopSec));
  const win = 1024;
  const frames = Math.max(0, Math.floor((len - win) / hop));
  const novelty = new Float32Array(frames);
  const activity = new Float32Array(frames);
  const left = channels[0];
  const right = channels[1] ?? channels[0];
  const re = new Float32Array(win);
  const im = new Float32Array(win);
  const hann = new Float32Array(win);
  for (let i = 0; i < win; i++) hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (win - 1)));
  const binHz = sampleRate / win;
  const loBin = Math.max(1, Math.floor(300 / binHz));
  const hiBin = Math.min(win / 2 - 1, Math.ceil(3400 / binHz));
  let prevSpec: Float32Array | null = null;
  let prevEnergy = 0;
  for (let f = 0; f < frames; f++) {
    const start = f * hop;
    let sideEnergy = 0;
    for (let i = 0; i < win; i++) {
      const l = left[start + i] ?? 0;
      const r = right[start + i] ?? 0;
      re[i] = ((l + r) / 2) * hann[i]; // centre = lead vocal
      im[i] = 0;
      const side = (l - r) / 2;
      sideEnergy += side * side;
    }
    fftMag(re, im);
    const spec = new Float32Array(hiBin - loBin + 1);
    let band = 0, flux = 0;
    for (let b = loBin; b <= hiBin; b++) {
      const mag = Math.hypot(re[b], im[b]) / win;
      spec[b - loBin] = mag;
      band += mag;
      if (prevSpec) flux += Math.max(0, mag - prevSpec[b - loBin]);
    }
    const centreRatio = band / (band + Math.sqrt(sideEnergy / win) * 8 + 1e-9);
    activity[f] = band * (0.35 + 0.65 * centreRatio);
    novelty[f] = flux * (0.4 + 0.6 * centreRatio) + Math.max(0, band - prevEnergy) * 0.5;
    prevSpec = spec;
    prevEnergy = band;
  }
  // Smooth activity a little (vocal phrases, not spikes).
  const smooth = new Float32Array(frames);
  for (let f = 0; f < frames; f++) {
    let s = 0, c = 0;
    for (let k = -2; k <= 2; k++) {
      const j = f + k;
      if (j >= 0 && j < frames) { s += activity[j]; c++; }
    }
    smooth[f] = s / c;
  }
  return {
    hop: hopSec,
    novelty: normalize(novelty),
    activity: normalize(smooth),
    duration: len / sampleRate,
  };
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
  scores.sort((a, b) => a - b);
  const median = scores[Math.floor(scores.length / 2)];
  const zeroScore = globalScore(synced, f, 0, 1);
  const confidence = Math.max(0, Math.min(1,
    (best.score - median) / (Math.abs(median) + 0.35)));
  // Only trust a calibration that clearly beats doing nothing, or a
  // near-zero offset (already synced — local warp still helps words).
  const applied = confidence > 0.18 && best.score >= zeroScore - 0.02;
  if (!applied) {
    return { lines, offset: best.offset, scale: best.scale, confidence, applied: false, meanAbsShift: 0 };
  }
  // 2) Apply global, then DTW local warp per line.
  const base = synced.map((l) => l.time * best.scale + best.offset);
  const warped = warpTimes(base, 0.8, 0.05,
    (t) => 2.4 * peakNear(f.novelty, f.hop, t) + 0.8 * at(f.activity, f.hop, t + 0.15),
    0.9);
  let shiftSum = 0;
  synced.forEach((l, i) => {
    // Flux peaks lag the true vocal attack by ~150ms on soft onsets.
    warped[i] -= 0.15;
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
          l.words.map((w) => w.start + delta), 0.45, 0.05,
          (t) => 2.0 * peakNear(f.novelty, f.hop, t, 0.04),
          1.4);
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
const CACHE_KEY = 'mj-lyrics-align-v1';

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
  const res = await fetch(url).catch(() => null);
  if (!res?.ok) return null;
  const buf = await res.arrayBuffer().catch(() => null);
  if (!buf || buf.byteLength < 100_000) return null;
  const ctx = new OfflineAudioContext(2, 1, 22050);
  const decoded = await ctx.decodeAudioData(buf).catch(() => null);
  if (!decoded) return null;
  const channels: Float32Array[] = [];
  for (let c = 0; c < Math.min(2, decoded.numberOfChannels); c++) {
    channels.push(decoded.getChannelData(c).slice());
  }
  const result = await new Promise<AlignResult | null>((resolve) => {
    try {
      const worker = new Worker(new URL('./align.worker.ts', import.meta.url), { type: 'module' });
      const timer = setTimeout(() => { worker.terminate(); resolve(null); }, 30_000);
      worker.onmessage = (e: MessageEvent<AlignResult>) => {
        clearTimeout(timer); worker.terminate(); resolve(e.data);
      };
      worker.onerror = () => { clearTimeout(timer); worker.terminate(); resolve(null); };
      worker.postMessage(
        { channels, sampleRate: decoded.sampleRate, lines },
        channels.map((c) => c.buffer),
      );
    } catch {
      // Worker unavailable: run inline (still correct, may jank briefly).
      try { resolve(alignLines(lines, analyzePcm(channels, decoded.sampleRate))); }
      catch { resolve(null); }
    }
  });
  if (!result?.applied) return null;
  writeCache(trackId, result.lines, result);
  return result.lines;
}
