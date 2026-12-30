import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

// Mouade: "repeat button glitch appears multiple times" (2026-12-30).
// There must be exactly ONE repeat control in Now Playing (the dock),
// none duplicated in the queue header, and the repeat-one badge must
// not be dragged over the icon by a later CSS override (that garbled
// the glyph and read as a duplicated button).
const np = app.slice(app.indexOf('function NowPlaying'),
  app.indexOf('function TrackMenu'));

test('np: exactly one repeat control, in the dock only', () => {
  assert.equal((np.match(/<Icon name="repeat"/g) || []).length, 1);
  assert.equal((np.match(/onClick=\{cycleRepeat\}/g) || []).length, 1);
  assert.equal((np.match(/className="repeat-one"/g) || []).length, 1);
  // Dock stays the 5 labeled actions: lyrics/shuffle/share/repeat/queue.
  assert.equal((np.match(/np-bottom-btn/g) || []).length, 5);
});

test('np: queue header carries no repeat/shuffle duplicate', () => {
  const head = np.slice(np.indexOf('queue-head'),
    np.indexOf('{queue.map'));
  assert.doesNotMatch(head, /repeat|shuffle|queue-tools|<Icon/);
  assert.doesNotMatch(app, /queue-tools/);
  assert.doesNotMatch(css, /\.queue-tools/);
});

test('np: one canonical repeat-one badge rule, outside the icon corner', () => {
  assert.equal((css.match(/\.repeat-one\{/g) || []).length, 1);
  assert.match(css,
    /\.repeat-one\{position:absolute;top:-6px;inset-inline-end:-10px;/);
  // The old QA override that covered the arrowhead must not return.
  assert.doesNotMatch(css, /\.repeat-one\{inset-inline-end:-2px/);
  // Stable badge anchor.
  assert.match(css, /\.np-action-icon\{[^}]*width:22px;height:22px/);
});

test('np: dock buttons compositor-promoted (no backdrop ghost duplicate)', () => {
  assert.match(css,
    /\.np-dock \.np-bottom-btn\{[^}]*transform:translateZ\(0\)/);
  assert.match(css,
    /\.np-dock \.np-bottom-btn:active\{transform:scale\(\.94\) translateZ\(0\)\}/);
});
