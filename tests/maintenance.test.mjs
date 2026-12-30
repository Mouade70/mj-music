import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('maintenance switch gates the whole app and is one-line reversible', () => {
  const flag = read('src/maintenance.ts');
  assert.match(flag, /export const MAINTENANCE_MODE = (true|false);/);
  const main = read('src/main.tsx');
  // Maintenance screen replaces App; engine/PWA/native init skipped.
  assert.match(main, /MAINTENANCE_MODE \? <Maintenance \/> : <App \/>/);
  assert.match(main, /if \(!MAINTENANCE_MODE\) \{/);
  // Service-worker registration still runs so returning visitors
  // receive both the maintenance build and the eventual revert.
  assert.match(main, /navigator\.serviceWorker\.register\('\/sw\.js'/);
});

test('maintenance screen copy: repairs + engine change, data safe, no fake ETA', () => {
  const screen = read('src/Maintenance.tsx');
  assert.match(screen, /Maintenance in progress/);
  assert.match(screen, /rebuilding/);
  assert.match(screen, /temporarily offline while we make repairs and/);
  assert.match(screen, /replace the engine/);
  assert.match(screen, /Your account, library and downloads are safe/);
  assert.doesNotMatch(screen, /\b\d+\s*(minutes?|hours?|days?)\b/i);
  // Brand rules: no purple, reduced motion respected.
  assert.doesNotMatch(screen, /purple|#8b5cf6|#a855f7/i);
  assert.match(screen, /prefers-reduced-motion/);
});
