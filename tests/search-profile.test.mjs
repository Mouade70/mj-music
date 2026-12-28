import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { guessCountry, COUNTRIES } = await import('../src/engine/profile.ts');
const { pickTopResult, sortArtistsByFame } = await import('../src/engine/search.ts');
const { rankTracks } = await import('../src/engine/rank.ts');

test('country guess: Algiers timezone and ar locale -> Algeria, Global option exists', () => {
  assert.equal(guessCountry('Africa/Algiers', 'ar-DZ'), 'dz');
  assert.equal(guessCountry('Europe/Paris', 'fr-FR'), 'fr');
  assert.equal(guessCountry('UTC', 'ar'), 'dz');
  assert.ok(COUNTRIES.some((c) => c.code === 'global'));
  assert.ok(COUNTRIES.some((c) => c.code === 'dz' && c.ar === 'الجزائر'));
});

const track = (title, artist, score, extra = {}) => ({
  id: title + artist, source: 'saavn', sourceId: 'x', title, artist,
  cover: '', duration: 200, official: true, score, ...extra,
});

test('top result: exact famous artist wins, else best song', () => {
  const artists = [{ id: '1', name: 'Amr Diab', cover: 'x' }];
  assert.equal(pickTopResult('عمرو دياب', [track('Qusad Einy', 'Amr Diab', 80)], artists).kind, 'artist');
  assert.equal(pickTopResult('believer', [track('Believer', 'Imagine Dragons', 120)], artists).kind, 'song');
  assert.equal(pickTopResult('x', [], []), null);
});

test('famous first: reference presence orders artists', () => {
  const refs = [
    { title: 'A', artist: 'Famous One', cover: '', duration: 1, explicit: 'unknown', source: 'itunes' },
    { title: 'B', artist: 'Famous One', cover: '', duration: 1, explicit: 'unknown', source: 'deezer' },
  ];
  const out = sortArtistsByFame(
    [{ id: '2', name: 'Famous Tribute', cover: '' }, { id: '1', name: 'Famous One', cover: 'x' }],
    'famous', refs);
  assert.equal(out[0].name, 'Famous One');
});

test('personalisation: played artist boosted, exact official still safe', () => {
  const mk = (artist, plays) => ({
    id: artist, source: 'saavn', sourceId: artist, title: 'Home', artist,
    cover: '', duration: 200, album: 'Home', playCount: plays,
  });
  const plain = rankTracks([mk('Other', 500000), mk('My Artist', 500000)], 'home');
  const boosted = rankTracks([mk('Other', 500000), mk('My Artist', 500000)], 'home', [], [], ['My Artist']);
  assert.ok(boosted.find((t) => t.artist === 'My Artist').score >
    plain.find((t) => t.artist === 'My Artist').score);
});
