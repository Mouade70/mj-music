import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { guessCountry, COUNTRIES, flagUrl, loadProfile, saveProfile } = await import('../src/engine/profile.ts');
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

test('auto country: timezone wins, then locale region, then language', () => {
  assert.equal(guessCountry('Africa/Algiers', 'fr-FR'), 'dz');
  assert.equal(guessCountry('America/Sao_Paulo', 'en-US'), 'br');
  assert.equal(guessCountry('America/Vancouver', 'en-US'), 'ca');
  assert.equal(guessCountry('UTC', 'ar-MA'), 'ma');
  assert.equal(guessCountry('UTC', 'zh-Hans-CN'), 'cn');
  assert.equal(guessCountry('America/Chicago', 'en-US'), 'us');
  assert.equal(guessCountry('UTC', 'xx-YY'), 'global');
});
test('flagUrl: flagcdn image for a country, null for global/unknown', () => {
  assert.equal(flagUrl('dz'), 'https://flagcdn.com/w40/dz.png');
  assert.equal(flagUrl('DZ', 80), 'https://flagcdn.com/w80/dz.png');
  assert.equal(flagUrl('global'), null);
  assert.equal(flagUrl('xx'), null);
});
test('profile country: unset auto-detects, explicit global is kept', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  globalThis.window = { dispatchEvent: () => true };
  store.set('mj-profile', JSON.stringify({ name: 'MJ', country: 'global' }));
  assert.ok(COUNTRIES.some((c) => c.code === loadProfile().country));
  saveProfile({ name: 'MJ', country: 'global', countrySet: true });
  assert.equal(loadProfile().country, 'global');
  saveProfile({ name: 'MJ', country: 'dz', countrySet: true });
  assert.equal(loadProfile().country, 'dz');
  // editing the name must not lose the explicit pick
  saveProfile({ name: 'Mouade', country: 'global', countrySet: true });
  saveProfile({ name: 'MJ2', country: 'global' });
  assert.equal(loadProfile().country, 'global');
});
