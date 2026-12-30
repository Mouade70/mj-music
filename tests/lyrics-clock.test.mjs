import test from 'node:test';
import assert from 'node:assert/strict';
import './ts-loader.mjs';
const { newEmbedClock, tickEmbedClock } = await import('../src/engine/lyrics.ts');
test('embed clock advances with music between polls', () => {
  const c = newEmbedClock(10, 0);
  assert.ok(Math.abs(tickEmbedClock(c, 10, true, false, 400) - 10.4) < 0.01);
  assert.ok(Math.abs(tickEmbedClock(c, 10.5, true, false, 900) - 10.9) < 0.25);
});
test('pause does not make lyrics jump ahead on resume', () => {
  const c = newEmbedClock(10, 0);
  tickEmbedClock(c, 10, true, false, 500);
  assert.equal(tickEmbedClock(c, 10.5, false, false, 1000), 10.5);
  assert.equal(tickEmbedClock(c, 10.5, false, false, 11000), 10.5); // 10s pause
  const resumed = tickEmbedClock(c, 10.5, true, false, 11400);
  assert.ok(resumed < 11.1, `resumed at ${resumed}, not +pause length`);
});
test('buffering freezes and interpolation never runs away', () => {
  const c = newEmbedClock(20, 0);
  const frozen = tickEmbedClock(c, 20, true, true, 5000);
  assert.ok(frozen <= 20.65);
  const c2 = newEmbedClock(20, 0);
  assert.ok(tickEmbedClock(c2, 20, true, false, 60000) <= 20.65); // capped past last sample
});
test('seek re-anchors immediately', () => {
  const c = newEmbedClock(10, 0);
  tickEmbedClock(c, 10, true, false, 500);
  assert.equal(tickEmbedClock(c, 90, true, false, 750), 90);
});
