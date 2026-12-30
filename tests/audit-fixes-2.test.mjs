import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { parseContentRange, resumeDecision, isValidRange, expectedResponseBytes, sizeVerdict } =
  await import('../src/engine/downloads.ts');
const { registryStatus } = await import('../src/engine/registry.ts');
const { singleFlight } = await import('../src/engine/supabase.ts');
const { PcmFeatureStream, analyzePcm } = await import('../src/engine/align.ts');

test('Saavn timeout is cleared in finally', () => {
  const src = readFileSync(new URL('../src/engine/saavn.ts', import.meta.url), 'utf8');
  assert.match(src, /catch \(e\) \{ lastErr = e; instanceDownUntil\.set\(base, Date\.now\(\) \+ 45_000\); \} finally \{\s*\/\/ Always release the timer[\s\S]*?clearTimeout\(timer\);/);
});

test('download resume validates range end, total and oversize', () => {
  assert.equal(resumeDecision(206, 100, 'bytes 100-199/1000'), 'append');
  assert.equal(resumeDecision(206, 100, 'bytes 100-99/1000'), 'fail'); // end < start
  assert.equal(resumeDecision(206, 100, 'bytes 100-1000/1000'), 'fail'); // end == total
  assert.equal(resumeDecision(206, 100, 'bytes 100-199/900', 1000), 'fail'); // total changed
  assert.equal(resumeDecision(206, 100, 'bytes 90-199/1000'), 'fail'); // wrong start
  assert.equal(resumeDecision(206, 1001, 'bytes 1001-1002/1000', 1000), 'fail'); // past total
  assert.equal(isValidRange({ start: 0, end: 999, total: 1000 }), true);
  assert.equal(isValidRange({ start: 0, end: 1000, total: 1000 }), false);
  // Header cross-validation: span must equal content-length.
  assert.equal(expectedResponseBytes(206, 'bytes 100-199/1000', '100', 100, 1000), 100);
  assert.equal(expectedResponseBytes(206, 'bytes 100-199/1000', '101', 100, 1000), -1);
  assert.equal(expectedResponseBytes(206, 'bytes 100-199/1000', null, 100, 1000), 100);
  assert.equal(expectedResponseBytes(200, null, '1000', 0, 1000), 1000);
  assert.equal(expectedResponseBytes(200, null, '1001', 0, 1000), -1);
  assert.equal(expectedResponseBytes(200, null, null), undefined);
  // Exact final size: oversize rejected, not stored.
  assert.equal(sizeVerdict(1000, 1000), 'ok');
  assert.equal(sizeVerdict(999, 1000), 'short');
  assert.equal(sizeVerdict(1001, 1000), 'oversize');
  assert.deepEqual(parseContentRange('bytes 0-0/1'), { start: 0, end: 0, total: 1 });
});

test('registry verdict is per-artist: unknown vs unreachable vs inconclusive', () => {
  assert.equal(registryStatus({ answered: 2, unreachable: 0 }), 'unknown');
  assert.equal(registryStatus({ answered: 0, unreachable: 2 }), 'unreachable');
  assert.equal(registryStatus({ answered: 1, unreachable: 1 }), 'inconclusive');
  assert.equal(registryStatus({ answered: 1, unreachable: 0, deezerId: 1, deezerFans: 9000 }), 'verified');
  assert.equal(registryStatus({ answered: 2, unreachable: 0, itunesId: 1, deezerId: 2 }), 'verified');
  const src = readFileSync(new URL('../src/engine/registry.ts', import.meta.url), 'utf8');
  assert.ok(!src.includes('anyAnswered'), 'batch-level anyAnswered must be gone');
});

test('refresh single-flight shares one promise and resets after settle', async () => {
  let calls = 0;
  const run = singleFlight(async () => { calls++; await new Promise((r) => setTimeout(r, 20)); return calls; });
  const [a, b, c] = await Promise.all([run(), run(), run()]);
  assert.equal(calls, 1);
  assert.deepEqual([a, b, c], [1, 1, 1]);
  assert.equal(await run(), 2); // next call after settle runs again
  const src = readFileSync(new URL('../src/engine/supabase.ts', import.meta.url), 'utf8');
  assert.match(src, /refreshInflight/);
  assert.match(src, /async function freshToken\(\)[\s\S]*?return refreshSession\(\);/);
  assert.match(src, /async function forceRefresh\(\)[\s\S]*?return refreshSession\(\);/);
});

test('align streaming retains bounded PCM and matches batch analysis', () => {
  const sr = 11025, seconds = 30;
  const L = new Float32Array(sr * seconds), R = new Float32Array(sr * seconds);
  for (let i = 0; i < L.length; i++) {
    const v = Math.sin(2 * Math.PI * 440 * i / sr) * (Math.floor(i / sr) % 2 ? 0.6 : 0.05);
    L[i] = v; R[i] = v;
  }
  const stream = new PcmFeatureStream(sr);
  let maxRetained = 0;
  for (let o = 0; o < L.length; o += sr * 5) {
    stream.push(L.subarray(o, o + sr * 5), R.subarray(o, o + sr * 5));
    maxRetained = Math.max(maxRetained, stream.retainedSamples);
  }
  const streamed = stream.finish();
  assert.ok(maxRetained <= 1 << 15, `retained ${maxRetained}`);
  assert.ok(Math.abs(streamed.duration - seconds) < 0.01);
  const batch = analyzePcm([L, R], sr);
  assert.equal(streamed.novelty.length, batch.novelty.length);
  for (let i = 0; i < streamed.novelty.length; i += 37) {
    assert.ok(Math.abs(streamed.novelty[i] - batch.novelty[i]) < 1e-6);
    assert.ok(Math.abs(streamed.activity[i] - batch.activity[i]) < 1e-6);
  }
  const src = readFileSync(new URL('../src/engine/align.ts', import.meta.url), 'utf8');
  assert.ok(!src.includes('getChannelData(c).slice()'), 'no whole-channel copies');
  assert.match(src, /OfflineAudioContext\(2, 1, 11025\)/);
});

test('RLS: no self-referencing policy; trigger pins protected fields', () => {
  for (const f of ['schema.sql', 'ban.sql', 'rls-recursion-fix.sql']) {
    const sql = readFileSync(new URL(`../supabase/${f}`, import.meta.url), 'utf8');
    assert.ok(!/role\s*=\s*\(select role from public\.profiles/.test(sql), f);
    assert.match(sql, /protect_profile_fields/, f);
    assert.match(sql, /new\.role := old\.role/, f);
    assert.match(sql, /new\.banned := old\.banned/, f);
    assert.match(sql, /before update on public\.profiles/, f);
  }
});
