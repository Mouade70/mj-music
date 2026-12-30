import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

// 2026-12-30 screenshot (Babydoll, Low Data 96kbps, light theme):
// the Now Playing dock was a huge empty white rectangle. NP is a
// dark surface in both themes with white icons/labels, but the
// lite/low-data layer painted the dock with the light theme's
// --elevated (#FFFFFF) — white on white, only the accent pill
// showed. These guards keep the dock dark in every mode.
test('np-dock: lite/low-data never paints the dock with a theme surface', () => {
  const lite = css.slice(css.indexOf('Low-data / lite mode'));
  // The generic flat-chrome list (background:var(--elevated)) must
  // not include .np-dock.
  const flatList = lite.slice(lite.indexOf('html.mj-lite .glass'),
    lite.indexOf('background:var(--elevated)'));
  assert.doesNotMatch(flatList, /\.np-dock/);
  // No dark-only rescue either: the dock rule is theme-independent.
  assert.doesNotMatch(lite, /mj-lite\[data-theme="dark"\] \.np-dock/);
  assert.match(lite,
    /html\.mj-lite \.np-dock\{\s*\n\s*background:rgba\(28,28,28,\.97\);color:#fff;/);
  assert.match(lite,
    /html\.mj-lite \.np-dock \.np-bottom-btn\{color:rgba\(255,255,255,\.85\)\}/);
  assert.match(lite,
    /html\.mj-lite \.np-dock \.np-bottom-btn\.accent\{color:#fff;/);
});

test('np-dock: base glass is dark-tinted with white foreground, both themes', () => {
  assert.match(css,
    /\.np-dock\{margin-top:14px;padding:8px 10px;border-radius:26px;color:#fff;\s*\n\s*background:rgba\(28,28,28,\.42\);/);
  // Reduced transparency: opaque dark, never a light surface.
  assert.match(css,
    /\.np-dock\{background:rgba\(28,28,28,\.97\);color:#fff;backdrop-filter:none;/);
  // No reserved empty strip above the actions when there is no
  // volume row (that strip made the white dock look huge/empty).
  assert.match(css,
    /\.np-dock \.np-bottom\{display:grid;grid-template-columns:repeat\(5,1fr\);\s*\n\s*gap:2px;padding:0;margin-top:0;border-top:none\}/);
  assert.match(css, /\.np-dock:has\(\.np-volume\) \.np-bottom\{/);
});

test('np-dock: player pins theme-color black while open (no white/red bar)', () => {
  const np = app.slice(app.indexOf('function NowPlaying'));
  assert.match(np, /meta\[name=theme-color\]/);
  assert.match(np, /setAttribute\('content', '#000000'\)/);
  assert.match(np, /dataset\.theme === 'dark'/);
});
