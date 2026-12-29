import { test } from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
const { parseLyrics, lyricIndexAt } = await import('../src/engine/lyrics.ts');

test('offset tag shifts lyrics earlier', () => {
  const l = parseLyrics('[offset:+500]\n[00:10.00]hello world\n[00:14.00]next line here');
  assert.equal(l[0].time, 9.5);
});
test('lead-in: line activates 550ms early, user offset adds', () => {
  const l = parseLyrics('[00:10.00]hello world\n[00:14.00]next line here');
  assert.equal(lyricIndexAt(l, 9.3), -1);
  assert.equal(lyricIndexAt(l, 9.5), 0); // 9.5+0.55 >= 10
  assert.equal(lyricIndexAt(l, 13.4, 0.5), 1); // user +0.5 earlier
  assert.equal(lyricIndexAt(l, 10.0, -0.7), -1); // user delays
});
test('mocked clock sweep: no line skipped at 60fps', () => {
  const l = parseLyrics('[00:01.00]a b c\n[00:02.00]d e f\n[00:03.00]g h i');
  const seen = new Set();
  for (let t = 0; t < 4; t += 1 / 60) seen.add(lyricIndexAt(l, t));
  assert.deepEqual([...seen].sort(), [-1, 0, 1, 2]);
});
