import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { swrPeek, swrWrite, swrDedupe, swrWarm, swrClear } = await import('../src/engine/swr.ts');
const { sizedArt } = await import('../src/engine/artwork.ts');

test('SWR cache returns stale instantly and dedupes concurrent loads', async () => {
  swrClear();
  assert.equal(swrPeek('chart:dz:20'), null);
  swrWrite('chart:dz:20', [{ id: 'a' }]);
  assert.deepEqual(swrPeek('chart:dz:20').data, [{ id: 'a' }]);
  let calls = 0;
  const load = () => new Promise((r) => setTimeout(() => r(++calls), 10));
  const [x, y] = await Promise.all([swrDedupe('k', load), swrDedupe('k', load)]);
  assert.equal(x, 1); assert.equal(y, 1); assert.equal(calls, 1);
});

test('SWR warm skips fresh entries, refreshes stale ones', async () => {
  swrClear();
  let calls = 0;
  const load = async () => ++calls;
  swrWarm('radio', 60_000, load);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);
  assert.equal(swrPeek('radio').data, 1);
  swrWarm('radio', 60_000, load); // still fresh: no second fetch
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 1);
  swrWarm('radio', 0, load); // stale window: revalidate
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls, 2);
});

test('sizedArt rewrites official CDN sizes, leaves others alone', () => {
  assert.equal(
    sizedArt('https://is1-ssl.mzstatic.com/image/thumb/x/1000x1000bb.jpg', 160),
    'https://is1-ssl.mzstatic.com/image/thumb/x/160x160bb.jpg');
  assert.equal(
    sizedArt('https://e-cdns-images.dzcdn.net/images/cover/abc/1000x1000-000000-80-0-0.jpg', 400),
    'https://e-cdns-images.dzcdn.net/images/cover/abc/400x400-000000-80-0-0.jpg');
  assert.equal(
    sizedArt('https://c.saavncdn.com/123/cover-500x500.jpg', 160),
    'https://c.saavncdn.com/123/cover-160x160.jpg');
  assert.equal(sizedArt('https://example.com/a.jpg', 160), 'https://example.com/a.jpg');
  assert.equal(sizedArt('', 160), '');
});

const { swrRevalidate, swrIsFresh, SWR_MAX_STALE_MS } = await import('../src/engine/swr.ts');

// Controllable clock for expiry/freshness tests.
async function withClock(start, fn) {
  const real = Date.now;
  let now = start;
  Date.now = () => now;
  try { await fn((ms) => { now += ms; }); } finally { Date.now = real; }
}

test('SWR revalidate: fresh skips fetch, changed data replaces cache', async () => {
  await withClock(1_000_000, async (advance) => {
    swrClear();
    swrWrite('chart', [{ id: 'a' }]);
    let calls = 0;
    const load = async () => { calls++; return [{ id: 'b' }]; };
    const fresh = await swrRevalidate('chart', load, { freshMs: 60_000 });
    assert.equal(calls, 0); // inside fresh window: no fetch
    assert.deepEqual(fresh, { data: [{ id: 'a' }], fromCache: true, stale: false, changed: false });
    advance(61_000); // stale now
    const next = await swrRevalidate('chart', load, { freshMs: 60_000 });
    assert.equal(calls, 1);
    assert.equal(next.changed, true);
    assert.deepEqual(swrPeek('chart').data, [{ id: 'b' }]); // cache updated
    assert.equal(swrIsFresh(swrPeek('chart'), 60_000), true);
  });
});

test('SWR revalidate: identical data reports unchanged and refreshes timestamp', async () => {
  await withClock(2_000_000, async (advance) => {
    swrClear();
    swrWrite('chart', [{ id: 'a' }]);
    const at0 = swrPeek('chart').at;
    advance(120_000);
    const r = await swrRevalidate('chart', async () => [{ id: 'a' }], { freshMs: 60_000 });
    assert.equal(r.changed, false);
    assert.equal(r.fromCache, false);
    assert.ok(swrPeek('chart').at > at0); // revalidation extends freshness
  });
});

test('SWR expiry: entries past max-stale are never served', async () => {
  await withClock(3_000_000, async (advance) => {
    swrClear();
    swrWrite('chart', [{ id: 'old' }]);
    advance(SWR_MAX_STALE_MS + 1);
    assert.equal(swrPeek('chart'), null); // expired + evicted
    // network failure after expiry propagates instead of serving ancient data
    swrWrite('chart', [{ id: 'old' }]);
    advance(SWR_MAX_STALE_MS + 1);
    await assert.rejects(
      swrRevalidate('chart', async () => { throw new Error('offline'); }, { freshMs: 60_000 }),
      /offline/);
    // custom shorter max-stale honoured
    swrWrite('search:x', [1]);
    advance(10_000);
    assert.equal(swrPeek('search:x', 5_000), null);
  });
});

test('SWR network failure serves stale within max-stale, then retry recovers', async () => {
  await withClock(4_000_000, async (advance) => {
    swrClear();
    swrWrite('chart', [{ id: 'a' }]);
    advance(120_000); // stale but not expired
    const r = await swrRevalidate('chart', async () => { throw new Error('offline'); }, { freshMs: 60_000 });
    assert.deepEqual(r, { data: [{ id: 'a' }], fromCache: true, stale: true, changed: false });
    assert.deepEqual(swrPeek('chart').data, [{ id: 'a' }]); // cache preserved
    const ok = await swrRevalidate('chart', async () => [{ id: 'b' }], { freshMs: 60_000 });
    assert.equal(ok.changed, true);
    assert.deepEqual(swrPeek('chart').data, [{ id: 'b' }]);
  });
});

test('SWR empty result evicts stale cache; failed dedupe does not poison retries', async () => {
  await withClock(5_000_000, async (advance) => {
    swrClear();
    swrWrite('search:x', [{ id: 'a' }]);
    advance(120_000);
    const r = await swrRevalidate('search:x', async () => [], { freshMs: 60_000 });
    assert.deepEqual(r.data, []);
    assert.equal(r.changed, true);
    assert.equal(swrPeek('search:x'), null); // stale copy cannot resurrect
    let calls = 0;
    const flaky = async () => { if (++calls === 1) throw new Error('boom'); return calls; };
    await assert.rejects(swrDedupe('flaky', flaky), /boom/);
    assert.equal(await swrDedupe('flaky', flaky), 2); // inflight cleared after failure
  });
});
