import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './ts-loader.mjs';
const art = await import('../src/engine/artwork.ts');
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('artwork: YouTube thumbs stripped, Apple upscaled to 1000', () => {
  assert.equal(art.stripYouTubeThumb('https://i.ytimg.com/vi/x/hqdefault.jpg'), '');
  assert.equal(art.isYouTubeThumb('https://img.youtube.com/vi/x/0.jpg'), true);
  assert.match(art.upscaleAppleArt('https://is1-ssl.mzstatic.com/a/100x100bb.jpg'), /1000x1000bb/);
});

test('artwork: match needs artist + title/album, no stealing', () => {
  const want = { title: 'Lover', artist: 'Taylor Swift', album: 'Lover', duration: 221 };
  const row = (title, artist, album) => ({ title, artist, album, art: 'https://is1-ssl.mzstatic.com/x/1000x1000bb.jpg', duration: 221 });
  assert.ok(art.artworkMatchScore(want, row('Lover', 'Taylor Swift', 'Lover')) >= 84);
  assert.equal(art.artworkMatchScore(want, row('Lover', 'Someone Else', 'Lover')), -1);
  assert.equal(art.artworkMatchScore(want, row('Other Song', 'Taylor Swift', 'Lover')), -1);
  // Transliteration variant with exact artist + album (Amr Diab).
  assert.ok(art.artworkMatchScore(
    { title: 'Tamally Maak', artist: 'Amr Diab', album: 'Tamally Maak' },
    row('Tamly Maak', 'Amr Diab', 'Tamally Maak')) >= 84);
});

test('artwork: official iTunes first, Deezer fallback, applied everywhere', () => {
  const a = read('src/engine/artwork.ts');
  assert.match(a, /itunes\.apple\.com\/search/);
  assert.match(a, /api\.deezer\.com\/search/);
  assert.match(a, /picture_xl/);
  for (const f of ['src/engine/search.ts', 'src/engine/global.ts', 'src/engine/saavn.ts',
    'src/engine/recommend.ts', 'src/App.tsx', 'src/store.ts', 'src/components/Collab.tsx']) {
    assert.match(read(f), /enrichArtwork/, f);
  }
  assert.match(read('src/engine/search.ts'), /officialRefCover/);
  assert.doesNotMatch(read('src/engine/search.ts'), /cover: t\.cover \|\| ref\.cover/);
  assert.doesNotMatch(read('src/engine/global.ts'), /e\.artwork && !best\.cover/);
});

test('artwork: Saavn sizes snap to served 50/150/500 (160/400 404)', () => {
  const u = 'https://c.saavncdn.com/048/X-500x500.jpg';
  assert.match(art.sizedArt(u, 160), /-150x150\.jpg/);
  assert.match(art.sizedArt(u, 400), /-500x500\.jpg/);
  assert.match(art.sizedArt(u, 800), /-500x500\.jpg/);
  assert.match(art.sizedArt('https://is1-ssl.mzstatic.com/a/1000x1000bb.jpg', 160), /160x160bb/);
});

test('artwork: honorific/transliteration/duration-drift matches, no stealing', () => {
  const row = (title, artist, duration) => ({ title, artist, art: 'https://e-cdns-images.dzcdn.net/x/1000x1000-1.jpg', duration });
  // Cheb Khaled (Saavn) = Khaled (iTunes/Deezer), duration drift 20s.
  assert.ok(art.artworkMatchScore({ title: 'Didi', artist: 'Cheb Khaled', duration: 200 }, row('Didi', 'Khaled', 220)) >= 80);
  assert.ok(art.artworkMatchScore({ title: 'Nour El Ain', artist: 'Amr Diab' }, row('Noor Al Ain', 'Amr Diab')) >= 80);
  assert.equal(art.artworkMatchScore({ title: 'Dalida', artist: 'Soolking' }, row('Dalida', 'Tankyet')), -1);
  assert.equal(art.artworkMatchScore({ title: 'Hello', artist: 'Adele', duration: 295 }, row('Hello', 'Adele', 600)), -1);
});

test('artwork: multi-country iTunes, plain Deezer, Saavn last resort, expiring cache', () => {
  const a = read('src/engine/artwork.ts');
  assert.match(a, /'FR'/);
  assert.match(a, /saavnArt/);
  assert.match(a, /ART_NEG_TTL/);
  assert.match(a, /mj-artwork-v2/);
  assert.match(a, /errors === 0/);
});
