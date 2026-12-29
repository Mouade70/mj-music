import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Borrowed-strength engine batch: ListenBrainz open graph, provider
// abstraction + health, Arabic catalogue source, self-host config.

const { parseSimilarArtists } = await import('../src/engine/listenbrainz.ts');
const { PROVIDERS, providersOfKind } = await import('../src/engine/providers.ts');
const { INSTANCES } = await import('../src/engine/saavn.ts');

test('ListenBrainz similar-artists payload parses sorted by score', () => {
  const rows = parseSimilarArtists([
    { name: 'Sia', artist_mbid: 'a', score: 1711 },
    { name: 'Ed Sheeran', artist_mbid: 'b', score: 2124 },
    { name: '', artist_mbid: 'c', score: 9999 },
    null,
  ], 8);
  assert.deepEqual(rows.map((r) => r.name), ['Ed Sheeran', 'Sia']);
  assert.deepEqual(parseSimilarArtists({ nope: true }), []);
});

test('provider abstraction: playback has Saavn instances + Audius fallback', () => {
  const playback = providersOfKind('playback');
  assert.ok(playback.length >= 4);
  assert.ok(playback[0].id.startsWith('saavn:'));
  assert.equal(playback[playback.length - 1].id, 'audius');
  assert.ok(providersOfKind('graph').some((p) => p.id === 'listenbrainz'));
  assert.ok(PROVIDERS.every((p) => /^https:\/\//.test(p.probe)));
});

test('self-host config: VITE_SAAVN_INSTANCES wired, public fallback kept', () => {
  const src = readFileSync(new URL('../src/engine/saavn.ts', import.meta.url), 'utf8');
  assert.match(src, /VITE_SAAVN_INSTANCES/);
  assert.ok(INSTANCES.includes('https://saavn.vercel.app'));
  const doc = readFileSync(new URL('../docs/ENGINE_PROVIDERS.md', import.meta.url), 'utf8');
  assert.match(doc, /bom1/);
});

test('related artists merge ListenBrainz graph first', () => {
  const src = readFileSync(new URL('../src/engine/related.ts', import.meta.url), 'utf8');
  assert.match(src, /listenbrainzSimilarArtists/);
  assert.match(src, /\[\.\.\.lb, \.\.\.lf, \.\.\.dz\]/);
});

test('Arabic catalogue: EG/SA/AE chart source + Maghreb blend', () => {
  const src = readFileSync(new URL('../src/engine/global.ts', import.meta.url), 'utf8');
  assert.match(src, /export async function arabicChartTracks/);
  assert.match(src, /fetchItunesTopSongs\('eg'/);
  assert.match(src, /arabicChartTracks\(limit\)/);
});
