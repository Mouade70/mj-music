import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { LruCache, RequestGuard } = await import('../src/engine/cache.ts');

test('MM007 LruCache evicts least-recently-used beyond maxEntries', () => {
  const c = new LruCache({ maxEntries: 3 });
  c.set('a', 1); c.set('b', 2); c.set('c', 3);
  assert.equal(c.get('a'), 1); // a is now hottest; b is coldest
  c.set('d', 4);
  assert.equal(c.size, 3);
  assert.equal(c.has('b'), false);
  assert.equal(c.get('a'), 1);
  assert.equal(c.get('c'), 3);
  assert.equal(c.get('d'), 4);
});

test('MM007 LruCache expires entries after ttlMs', () => {
  let now = 1_000;
  const c = new LruCache({ maxEntries: 10, ttlMs: 500, now: () => now });
  c.set('k', 'v');
  now = 1_499;
  assert.equal(c.get('k'), 'v');
  now = 1_500;
  assert.equal(c.get('k'), undefined);
  assert.equal(c.has('k'), false);
  assert.equal(c.size, 0);
});

test('MM007 LruCache caches null (negative results) distinctly from a miss', () => {
  const c = new LruCache({ maxEntries: 2 });
  c.set('miss', null);
  assert.equal(c.has('miss'), true);
  assert.equal(c.get('miss'), null);
  assert.equal(c.has('absent'), false);
  c.set('x', 1); c.set('y', 2); // evicts 'miss'
  assert.equal(c.has('miss'), false);
});

test('MM001 RequestGuard: latest request wins, stale ids never current', async () => {
  const guard = new RequestGuard();
  const commits = [];
  // Simulate two racing loads: A starts, B starts, A resolves last.
  const load = (name, delay) => {
    const req = guard.next();
    return new Promise((resolve) =>
      setTimeout(() => {
        if (guard.isCurrent(req)) commits.push(name);
        resolve();
      }, delay),
    );
  };
  await Promise.all([load('A', 30), load('B', 5)]);
  assert.deepEqual(commits, ['B']);
});

test('MM001 RequestGuard invalidate() cancels the in-flight generation', () => {
  const guard = new RequestGuard();
  const req = guard.next();
  assert.equal(guard.isCurrent(req), true);
  guard.invalidate(); // e.g. pause() during a load
  assert.equal(guard.isCurrent(req), false);
  assert.equal(guard.isCurrent(0), false);
  const next = guard.next();
  assert.equal(guard.isCurrent(next), true);
  assert.equal(guard.current, next);
});
