import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
const { transliterateArabic, queryVariants } = await import('../src/engine/text.ts');
const { queryCoverage } = await import('../src/engine/rank.ts');
const { facetCounts } = await import('../src/engine/filters.ts');

test('arabic phonetic transliteration', () => {
  assert.equal(transliterateArabic('طراب كينق'), 'trap king');
  assert.equal(transliterateArabic('كينق'), 'king');
  assert.equal(transliterateArabic('عمرو دياب'), 'Amr Diab');
  assert.equal(transliterateArabic('الشاب خالد'), 'Cheb Khaled');
  assert.equal(transliterateArabic('ايمينيم'), 'eminem');
  assert.ok(queryVariants('طراب كينق').includes('trap king'));
});
test('relevance threshold drops junk', () => {
  const junk = { title: 'Drub', artist: 'Young Astronauts Club', album: '' };
  const real = { title: 'Trap King', artist: 'Someone', album: '' };
  const qs = queryVariants('طراب كينق');
  assert.ok(queryCoverage(junk, qs) < 0.5);
  assert.ok(queryCoverage(real, qs) >= 0.5);
});
test('bollywood facet deprioritized unless asked', () => {
  const mk = (genre) => ({ title: 'x', artist: 'y', duration: 200, source: 'saavn', genre, explicit: 'unknown' });
  const tracks = [mk('Bollywood'), mk('Bollywood'), mk('Bollywood'), mk('Pop'), mk('Pop')];
  assert.equal(facetCounts(tracks, 'trap king').genres[0].value, 'Pop');
  assert.equal(facetCounts(tracks, 'bollywood').genres[0].value, 'Bollywood');
});
