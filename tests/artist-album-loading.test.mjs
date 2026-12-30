// Jul artist never loads (green empty) + Adele "21" no songs
// (2026-12-30). Root causes pinned here:
//  1. Official-album dedupe kept only the Deezer row for "21",
//     losing the iTunes collectionId -> no official tracklist, and
//     Saavn carries no playable Adele originals for most of 21.
//  2. Jul's artist page stacked sequential search batches with
//     unbounded artwork/registry stages (66 fetches, 11-39s).
//  3. Blank artist/album pages were SWR-cached (artist:v2/album:)
//     and served for up to 7 days; retry kept serving the blank.
import './ts-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const { mergeOfficialAlbums } = await import('../src/engine/registry.ts');
const { withStageDeadline } = await import('../src/engine/saavn.ts');

const saavn = readFileSync(new URL('../src/engine/saavn.ts', import.meta.url), 'utf8');
const registry = readFileSync(new URL('../src/engine/registry.ts', import.meta.url), 'utf8');
const artwork = readFileSync(new URL('../src/engine/artwork.ts', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');

test('mergeOfficialAlbums keeps both catalogue ids for Adele 21', () => {
  const merged = mergeOfficialAlbums([
    { title: '21', date: '2011-02-22', cover: 'deezer.jpg', type: 'album', source: 'deezer', deezerId: 192713382 },
    { title: '21', date: '2011-01-24', cover: 'itunes.jpg', type: 'album', source: 'itunes', collectionId: 1544491232, trackCount: 12 },
    { title: '30', date: '2021-11-19', cover: 'x.jpg', type: 'album', source: 'itunes', collectionId: 1590035691 },
  ]);
  assert.equal(merged.length, 2);
  const a21 = merged.find((a) => a.title === '21');
  assert.equal(a21.deezerId, 192713382);
  assert.equal(a21.collectionId, 1544491232);
  assert.equal(a21.trackCount, 12);
});

test('official tracklist tries iTunes collection, Deezer album, exact search', () => {
  assert.match(registry, /api\.deezer\.com\/album\/\$\{deezerId\}\/tracks/);
  assert.match(registry, /entity: 'album'/);
  assert.match(registry, /primaryArtist\(r\.artistName \|\| ''\) === primaryArtist\(artistName\)/);
  assert.match(saavn, /fetchOfficialAlbumTracklist\(off \|\|/);
  // Tracklist ships even when some tracks are playable (merged UI),
  // and per-track matching finds originals the sweeps miss.
  assert.match(saavn, /tracklist: tracklist\.length \? tracklist : undefined/);
  assert.match(saavn, /searchSongsRaw\(`\$\{want\.title\} \$\{artistName\}`, 10\)/);
  assert.match(app, /playableByTitle/);
  assert.match(app, /row-unavailable/);
});

test('withStageDeadline bounds a hung stage', async () => {
  const hung = new Promise(() => {});
  assert.equal(await withStageDeadline(hung, 20, 'fallback'), 'fallback');
  assert.equal(await withStageDeadline(Promise.resolve('ok'), 1000, 'fallback'), 'ok');
  assert.equal(await withStageDeadline(Promise.reject(new Error('x')), 1000, 'fallback'), 'fallback');
});

test('artist/album stages are deadline-bounded and parallel', () => {
  assert.match(saavn, /withStageDeadline\(fetchOfficialArtist\(base\.name\), 9000, null\)/);
  assert.match(saavn, /Promise\.all\(\[discographyJob, discoverJob\]\)/);
  assert.match(saavn, /withStageDeadline\(job, 3500, fallback\)/); // album resolution
  assert.match(artwork, /isDeezerArt\(a\.cover\)\) return/); // official cover not re-resolved
  assert.match(artwork, /Promise\.race\(\[job, new Promise/); // album+artist artwork deadlines
  assert.match(registry, /officialArtistCache/); // album page reuses artist profile
  assert.match(registry, /topRowsCache/); // no duplicate Deezer/iTunes top fetch
});

test('blank pages throw (error+retry) and old SWR keys are abandoned', () => {
  assert.match(saavn, /throw new Error\('artist-empty'\)/);
  assert.match(saavn, /throw new Error\('album-empty'\)/);
  assert.match(app, /artist:v4:/);
  assert.match(app, /album:v3:/);
  assert.doesNotMatch(app, /artist:v[23]:/);
  assert.doesNotMatch(app, /album:v2:/);
  // Album empty state has a retry, play buttons disable with no songs.
  assert.match(app, /disabled=\{!songs\.length\}/);
  assert.match(app, /disabled=\{!topSongs\.length\}/);
});
