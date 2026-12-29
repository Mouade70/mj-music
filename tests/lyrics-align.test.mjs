import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
const { analyzePcm, alignLines } = await import('../src/engine/align.ts');
const { parseLyrics } = await import('../src/engine/lyrics.ts');

// Synthetic song with KNOWN ground truth: centre "vocal" harmonic bursts
// at true line/word onsets over wide stereo backing noise. LRCLIB input
// is shifted late, like the real complaint. Measure error before/after.
function synth(trueTimes, shift) {
  const sr = 22050, dur = 70;
  const L = new Float32Array(sr * dur), R = new Float32Array(sr * dur);
  let seed = 42;
  const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let i = 0; i < L.length; i++) { // wide backing
    const n = (rnd() - 0.5) * 0.05;
    L[i] += n; R[i] -= n;
  }
  for (const t of trueTimes) {
    // each line: 4 word bursts
    for (let w = 0; w < 4; w++) {
      const start = Math.floor((t + w * 0.55) * sr);
      const len = Math.floor(0.42 * sr);
      const f0 = 180 + ((t * 7 + w * 40) % 160);
      for (let i = 0; i < len; i++) {
        const env = Math.min(1, i / (0.02 * sr)) * Math.exp(-i / (0.25 * sr));
        const v = env * 0.5 * (
          Math.sin(2 * Math.PI * f0 * i / sr) +
          0.6 * Math.sin(2 * Math.PI * f0 * 2 * i / sr) +
          0.3 * Math.sin(2 * Math.PI * f0 * 3 * i / sr));
        L[start + i] += v; R[start + i] += v; // centre vocal
      }
    }
  }
  const lrc = trueTimes.map((t, i) => {
    const lt = t + shift;
    const mm = String(Math.floor(lt / 60)).padStart(2, '0');
    const ss = (lt % 60).toFixed(2).padStart(5, '0');
    return `[${mm}:${ss}]line number ${i} sings here`;
  }).join('\n');
  return { channels: [L, R], sr, lines: parseLyrics(lrc) };
}

const mae = (got, want) =>
  got.reduce((a, g, i) => a + Math.abs(g - want[i]), 0) / want.length;

test('align engine recovers a +1.2s late LRCLIB shift', () => {
  const truth = [5, 10.5, 16, 22.5, 28, 34.5, 40, 46.5, 52, 58.5];
  const { channels, sr, lines } = synth(truth, 1.2);
  const before = mae(lines.map((l) => l.time), truth);
  const r = alignLines(lines, analyzePcm(channels, sr));
  const after = mae(r.lines.map((l) => l.time), truth);
  console.log(`shift +1.2s: MAE before=${before.toFixed(3)}s after=${after.toFixed(3)}s offset=${r.offset.toFixed(2)} conf=${r.confidence.toFixed(2)}`);
  assert.equal(r.applied, true);
  assert.ok(after < 0.25, `after MAE ${after}`);
  assert.ok(after < before / 4);
});

test('align engine recovers a -0.8s early shift and word onsets', () => {
  const truth = [4, 9.5, 15, 21.5, 27, 33.5, 39, 45.5, 51, 57.5];
  const { channels, sr, lines } = synth(truth, -0.8);
  const r = alignLines(lines, analyzePcm(channels, sr));
  const after = mae(r.lines.map((l) => l.time), truth);
  const wordTruth = truth.flatMap((t) => [0, 1, 2, 3].map((w) => t + w * 0.55));
  const wordGot = r.lines.flatMap((l) => (l.words ?? []).slice(0, 4).map((w) => w.start));
  const wordMae = mae(wordGot, wordTruth.slice(0, wordGot.length));
  console.log(`shift -0.8s: line MAE=${after.toFixed(3)}s word MAE=${wordMae.toFixed(3)}s`);
  assert.equal(r.applied, true);
  assert.ok(after < 0.25);
  assert.ok(wordMae < 0.3, `word MAE ${wordMae}`);
});

test('already-synced lyrics stay put (no wild warp)', () => {
  const truth = [5, 11, 17, 23, 29, 35, 41, 47, 53, 59];
  const { channels, sr, lines } = synth(truth, 0);
  const r = alignLines(lines, analyzePcm(channels, sr));
  if (r.applied) assert.ok(mae(r.lines.map((l) => l.time), truth) < 0.25);
});
