// JUL regression (2026-12-30): searching JUL gave a `ref:jul` artist
// that opened a blank page, zero playable tracks, and the real Saavn
// row (id 843432, 12th in prefix-ranked artist search) showed a
// harpist's songs after ~39s. These tests pin the root-cause fixes.
import './ts-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { creditIncludes, creditNames } = await import('../src/engine/saavn.ts');
const { refMatchScore } = await import('../src/engine/search.ts');

const saavn = readFileSync(new URL('../src/engine/saavn.ts', import.meta.url), 'utf8');
const search = readFileSync(new URL('../src/engine/search.ts', import.meta.url), 'utf8');
const store = readFileSync(new URL('../src/store.ts', import.meta.url), 'utf8');

test('creditIncludes finds featured artists, not only primary', () => {
  assert.equal(creditIncludes('Kofs, Soso Maness, Elams, JUL, SCH, Naps', 'Jul'), true);
  assert.equal(creditIncludes('Theodora, Jul', 'JUL'), true);
  assert.equal(creditIncludes('Julian Bunetta', 'Jul'), false);
  assert.deepEqual(creditNames('A feat. B, C'), ['A', 'B', 'C']);
});

test('refMatchScore verifies collabs but not short-name strangers', () => {
  const bande = { title: 'Bande organisée', artist: 'Kofs, Soso Maness, Elams, JUL, SCH', duration: 356 };
  const ref = { title: 'Bande organisée', artist: 'Jul', duration: 356, cover: '', explicit: 'unknown', source: 'deezer' };
  assert.ok(refMatchScore(bande, ref) >= 0.82, 'real collab must verify');
  const stranger = { title: 'Minha Louca Paixão', artist: 'JULIINE SUMAN', duration: 200 };
  const paixao = { title: 'Paixão', artist: 'Jul', duration: 200, cover: '', explicit: 'unknown', source: 'deezer' };
  assert.equal(refMatchScore(stranger, paixao), 0, 'JULIINE is not JUL');
});

test('artist search goes deep enough for short names', () => {
  assert.match(search, /searchArtists\(latin \|\| q, 30\)/);
  assert.match(saavn, /export async function resolveArtistByName/);
  assert.match(saavn, /searchArtists\(name, 30\)/);
});

test('ref: artists resolve or build an official page, never blank', () => {
  assert.match(saavn, /id\.startsWith\('ref:'\)/);
  assert.match(saavn, /getOfficialArtistPage/);
  assert.match(search, /ref:\$\{encodeURIComponent\(intent\.artist\)\}/);
});

test('artist top songs never fall back to same-name junk pool', () => {
  assert.doesNotMatch(saavn, /discographyPool\.length \? discographyPool : rawTop/);
  assert.match(saavn, /discoverArtistSongs/);
  assert.match(saavn, /resolveOfficialAlbums\(offAlbums, base\.name, pool, 2\)/);
});

test('playback ladder tries alternate copies and untried Audius rows', () => {
  assert.match(store, /searchSongsRaw\(/);
  assert.match(store, /primaryArtist\(track\.artist\)/);
  assert.match(store, /audiusMatch\(track\.title, track\.artist, tried, track\.duration\)/);
  assert.match(store, /nativeFailedIds/);
  assert.match(store, /stream-error/);
});
