import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const reg = readFileSync(new URL('../src/engine/registry.ts', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const saavn = readFileSync(new URL('../src/engine/saavn.ts', import.meta.url), 'utf8');
const search = readFileSync(new URL('../src/engine/search.ts', import.meta.url), 'utf8');
const recommend = readFileSync(new URL('../src/engine/recommend.ts', import.meta.url), 'utf8');
const global_ = readFileSync(new URL('../src/engine/global.ts', import.meta.url), 'utf8');

test('registry: authoritative sources, strict verdict', () => {
  assert.match(reg, /entity: 'musicArtist'/); // iTunes artist catalogue
  assert.match(reg, /api\.deezer\.com\/search\/artist/); // Deezer artist + nb_fan
  assert.match(reg, /musicbrainz\.org\/ws\/2\/artist/); // MusicBrainz tie-breaker
  assert.match(reg, /catalogues >= 2/);
  assert.match(reg, /deezerFans.*>= 5000/);
  assert.match(reg, /inDiscography/); // title must be a real recording
  assert.match(reg, /filterToRegistry/);
});

test('registry applied: search, home/charts, recommendations, radio, notifications', () => {
  assert.match(search, /filterToRegistry\(playable/);
  assert.match(global_, /filterToRegistry/);
  assert.match(recommend, /filterToRegistry/);
  assert.ok((app.match(/filterToRegistry/g) || []).length >= 3);
});

test('verified badge: small scalloped seal next to name', () => {
  assert.match(app, /SEAL_PATH/);
  assert.match(app, /width="14" height="14"/);
  assert.match(app, /strokeLinecap="round"/);
});

test('artist page: official image/fans/latest album, portrait hero', () => {
  assert.match(saavn, /fetchOfficialArtist/);
  assert.match(saavn, /latestOfficialAlbum/);
  assert.match(saavn, /official\?\.image \|\| base\.cover/);
  assert.match(saavn, /official\?\.fans \|\| d\.followerCount/);
  assert.match(app, /artist-portrait/);
  assert.match(app, /artist\.latest/);
  assert.match(reg, /picture_xl/);
  assert.match(reg, /release_date/);
});
