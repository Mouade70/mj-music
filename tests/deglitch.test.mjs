import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
test('install banner has no wordmark squeezing its text', () => {
  assert.match(app, /<Logo size=\{36\} wordmark=\{false\} \/>/);
  assert.match(css, /\.pwa-banner-text small\{[^}]*-webkit-line-clamp:2/);
});
test('dock never minimizes on scroll', () => {
  assert.doesNotMatch(app, /setMinimized\(true\)/);
});
test('no drifting blurred ambience or per-card rise-in', () => {
  assert.match(css, /\.np-bg,\.now-bg\{animation:none;transform:scale\(1\.25\)\}/);
  assert.match(css, /\.shelf \.card,\.shelf \.album-card,\.grid>\*,\.rows \.row\{animation:none\}/);
});
test('embed replaces artwork slot in Now Playing', () => {
  assert.match(css, /\.app:has\(\.yt-embed-wrap\.active\.large\) \.np-art\{visibility:hidden\}/);
  assert.match(css, /\.yt-embed-wrap\.large\{[^}]*width:min\(calc\(100vw - 40px\),460px\)/);
});
