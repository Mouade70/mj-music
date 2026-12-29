import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('instant shell paints before JS, small logo, fades out', () => {
  const html = read('index.html');
  assert.match(html, /id="mj-shell"/);
  assert.match(html, /\.sh-logo\{width:56px/);
  assert.match(read('src/main.tsx'), /mj-shell/);
});

test('fonts do not block first paint', () => {
  const html = read('index.html');
  assert.match(html, /rel="preload" as="style" href="https:\/\/fonts\.googleapis/);
  assert.doesNotMatch(html, /rel="stylesheet" href="https:\/\/fonts\.googleapis[^>]*>\s*<script>/);
});

test('manifest v7: no red theme, padded maskable icon', () => {
  const vite = read('vite.config.ts');
  assert.match(vite, /manifest-v7\.webmanifest/);
  assert.match(vite, /theme_color: '#000000'/);
  assert.doesNotMatch(vite, /theme_color: '#FA2D48'/);
  const gen = read('scripts/gen-icons.mjs');
  assert.match(gen, /inBar\(x, y, 128, 176, 40, 160\)/);
});

test('top picks fill width, no edge sliver, snap fully', () => {
  const css = read('src/styles.css');
  assert.match(css, /\.pick-card,\.pick-card\.skeleton\{flex-basis:100%/);
  assert.match(css, /\.pick-shelf\{scroll-snap-type:x mandatory\}/);
});

test('secondary engines are lazy, vendor chunk split', () => {
  const app = read('src/App.tsx');
  assert.doesNotMatch(app, /^import \{[^}]*\} from '\.\/engine\/(align|mirror|tunemymusic|local|match)'/m);
  assert.match(read('src/store.ts'), /import\('\.\/engine\/local'\)/);
  assert.match(read('vite.config.ts'), /manualChunks/);
});

test('no white edge: dock fade, shelf scrollbar/shadow sliver removed', () => {
  const css = read('src/white-edge.css');
  assert.match(css, /\.dock::before\{display:none!important\}/);
  assert.match(css, /\.shelf::-webkit-scrollbar[\s\S]*?width:0!important;height:0!important/);
  assert.match(css, /\.pick-card,\.pick-card\.skeleton\{box-shadow:none\}/);
  assert.match(css, /\.pick-shelf>\*\{animation:none!important\}/);
});
