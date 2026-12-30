import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const main = readFileSync(new URL('../src/main.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const boundary = readFileSync(new URL('../src/components/ErrorBoundary.tsx', import.meta.url), 'utf8');

test('white screen: error boundary wraps the app with dark fallback', () => {
  assert.match(main, /<ErrorBoundary>/);
  assert.match(boundary, /getDerivedStateFromError/);
  assert.match(boundary, /background: '#000'/);
  assert.match(boundary, /mj-chunk-reloaded/);
});

test('lyrics clock follows embed playback, not the paused audio element', () => {
  assert.match(app, /st\.embedVideoId/);
  assert.match(app, /tickEmbedClock/);
  assert.doesNotMatch(app, /const pos = audio\.currentTime \+ leadFor/);
});

test('lyrics auto-scroll yields to the user and can resync', () => {
  assert.match(app, /holdUntil/);
  assert.match(app, /lyrics-sync-pill/);
  assert.doesNotMatch(app, /scrollIntoView\(\{ block: 'center', behavior: 'smooth' \}\)/);
});

test('embed does not flash or cover lyrics', () => {
  assert.match(app, /lyrics-pip/);
  assert.match(app, /mj-np-view/);
  assert.match(css, /\.yt-embed-wrap\.lyrics-pip/);
  assert.match(css, /\.yt-embed-wrap\{opacity:0;transition:opacity/);
});

test('lyrics lines keep one font size (no per-line layout shift)', () => {
  const tail = css.slice(css.indexOf('Apple lyrics + player polish'));
  assert.match(tail, /\.lyric-line\{[^}]*font-size:calc\(32px/);
  assert.match(tail, /\.lyric-line\.active\{[^}]*font-size:calc\(32px/);
  assert.doesNotMatch(tail, /padding:26px 74px/);
});

test('embed tracks still align and Apple dots exist', () => {
  assert.match(app, /invidiousAudioUrl\(videoId\)/);
  assert.match(app, /lyrics-dots/);
  assert.match(css, /Apple Music lyrics pass/);
});
