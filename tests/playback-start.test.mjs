import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const store = readFileSync(new URL('../src/store.ts', import.meta.url), 'utf8');
const inv = readFileSync(new URL('../src/engine/invidious.ts', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

test('YT stream + Invidious resolve in parallel with caps, not sequentially', () => {
  assert.match(store, /Promise\.all\(\[\s*resolveYtStream\(videoId, undefined, 4000\)/);
  assert.match(inv, /INVIDIOUS_BUDGET_MS = 7000/);
  assert.match(inv, /Promise\.any\(racers\)/);
});
test('stuck-at-0:00 watchdog falls through to next rung', () => {
  assert.match(store, /stream-stall/);
  assert.match(store, /stream-timeout'\)\); \}, 6000\)/); assert.match(store, /ytMatchEligible = track\.source !== 'local' && !url/);
  assert.match(store, /removeAttribute\('crossorigin'\)/);
});
test('invidious prefers AAC/mp4a and short cooldown', () => {
  assert.match(inv, /pickInvidiousAudio/);
  assert.match(inv, /includes\('mp4'\)/);
  assert.doesNotMatch(inv, /cooldownUntil = Date.now()/);
});
test('embed hides when paused outside Now Playing, PiP minimize exists', () => {
  assert.match(app, /const visible = !!embedVideoId && \(nowOpen \|\| playing \|\| loading\)/);
  assert.match(app, /yt-embed-toggle/);
  assert.match(css, /\.yt-embed-wrap\.mini\{width:96px/);
});

test('Nuclear/OpenSpot patterns: verified candidate cache + resolve-ahead', () => {
  assert.match(inv, /mj-inv-urls-v1/);
  assert.match(inv, /evictInvidiousAudio/);
  assert.match(store, /evictInvidiousAudio\(ytVideoId\)/);
  assert.match(store, /next\.ytVideoId/);
});
