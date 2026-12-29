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
