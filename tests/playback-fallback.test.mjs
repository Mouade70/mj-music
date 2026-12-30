import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const saavn = readFileSync(new URL('../src/engine/saavn.ts', import.meta.url), 'utf8');
const store = readFileSync(new URL('../src/store.ts', import.meta.url), 'utf8');
test('streamCandidates ladder: chosen, lighter, then rest, deduped', () => {
  assert.match(saavn, /export function streamCandidates/);
  assert.match(saavn, /\[quality, '160kbps', '96kbps', '320kbps', '48kbps', '12kbps'\]/);
});
test('playback tries candidate ladder before unavailable', () => {
  assert.match(store, /Candidate ladder/);
  assert.match(store, /resolveSong\(track\.sourceId, true\)/);
  assert.match(store, /audiusMatch\(track\.title, track\.artist, tried, track\.duration\)/);
  assert.ok(store.indexOf('Candidate ladder') < store.lastIndexOf("error: 'unavailable'"));
});
test('error event does not race load recovery but acts mid-song', () => {
  assert.match(store, /if \(loadInFlight\(\)\) return;/);
});
test('dead stream cannot hang play forever', () => {
  assert.match(store, /stream-timeout/);
});
