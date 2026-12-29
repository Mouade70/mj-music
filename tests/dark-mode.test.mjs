import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

test('dark: light token layers are scoped away from dark', () => {
  // The 2026-12-29 bug: an unscoped :root light layer after the dark
  // tokens overrode them (equal specificity, later wins).
  assert.match(css, /:root:not\(\[data-theme="dark"\]\)\{\s*\n\s*--bg-grouped:#F2F2F2/);
  const lightLayer = css.slice(css.indexOf('Light-theme contrast'));
  assert.doesNotMatch(lightLayer, /\n:root\{[^}]*--label-2:rgba\(0,0,0/);
});

test('dark: final token layer re-asserts readable dark tokens', () => {
  const dark = css.slice(css.lastIndexOf('html[data-theme="dark"]{'));
  assert.match(dark, /--label:#FFFFFF/);
  assert.match(dark, /--label-2:rgba\(255,255,255,\.72\)/);
  assert.match(dark, /--label-3:rgba\(255,255,255,\.50\)/);
  assert.match(dark, /--surface-2:#2C2C2C/);
  assert.match(dark, /--search-fill:#1C1C1C/);
  assert.match(dark, /--glass-bg:rgba\(28,28,28,\.72\)/);
  assert.match(dark, /color-scheme:dark/);
  // No light values may leak into the final dark layer.
  assert.doesNotMatch(dark, /--label-2:rgba\(0,0,0/);
  assert.doesNotMatch(dark, /--glass-bg:rgba\(250,250,250/);
});

test('dark: chrome, inputs, sheets and ban screen covered', () => {
  for (const sel of ['.tabbar > .tab', '.search-circle', '.sidebar',
    '.skeleton', '.auth-input', '.segmented button.active',
    '.sheet', '.toast', '.ban-screen p'])
    assert.ok(css.includes(`[data-theme="dark"]`) && css.includes(sel), sel);
  assert.match(css, /\[data-theme="dark"\] select option\{background:#1C1C1C;color:#FFFFFF\}/);
});
