import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { parseCSV, parseJSON, parseAppleXML, parseM3U, detectAndParse } =
  await import('../src/engine/importer.ts');
const { lyricsKey, parseLyrics } = await import('../src/engine/lyrics.ts');

test('importer: valid CSV/JSON still parse', () => {
  const csv = parseCSV('Title,Artist\n"Hello, World",Some Artist\nSecond,Other\n');
  assert.equal(csv.items.length, 2);
  assert.equal(csv.items[0].title, 'Hello, World');

  const json = parseJSON(
    JSON.stringify({ name: 'Mix', tracks: [{ title: 'A', artist: 'B' }] }),
  );
  assert.equal(json.name, 'Mix');
  assert.deepEqual(json.items, [{ title: 'A', artist: 'B' }]);
});

test('importer: malformed CSV fails with a clear error, no crash', () => {
  assert.throws(() => parseCSV(''), /empty/i);
  assert.throws(() => parseCSV('   \n  '), /empty/i);
  assert.throws(() => parseCSV('Title,Artist\n'), /No songs found/i);
  // Truncated export: quoted field never closed.
  assert.throws(
    () => parseCSV('Title,Artist\n"Unclosed song,Some Artist\nNext,Other\n'),
    /truncated/i,
  );
  assert.throws(() => parseCSV(null), /empty/i);
  assert.throws(() => parseCSV(undefined), /empty/i);
});

test('importer: malformed JSON fails with a clear error, no crash', () => {
  assert.throws(() => parseJSON(''), /empty/i);
  assert.throws(() => parseJSON('{not json'), /not valid JSON/i);
  assert.throws(() => parseJSON('null'), /No songs found/i);
  assert.throws(() => parseJSON('42'), /No songs found/i);
  assert.throws(() => parseJSON('"just a string"'), /No songs found/i);
  assert.throws(() => parseJSON('{"tracks": 123}'), /No songs found/i);
  assert.throws(() => parseJSON('[1, null, {}, {"title": 5}]'), /No songs found/i);
  assert.throws(() => parseJSON('{"playlists": [null]}'), /No songs found|not valid/i);
});

test('importer: malformed Apple XML / M3U / detect fail clearly', () => {
  assert.throws(() => parseAppleXML(''), /empty/i);
  assert.throws(() => parseAppleXML('hello world'), /does not look like/i);
  assert.throws(
    () => parseAppleXML('<plist><dict><key>Tracks</key><dict></dict></dict></plist>'),
    /No songs found/i,
  );
  // Pathological nesting must not stack-overflow.
  const deep = '<plist>' + '<array>'.repeat(500) + '</array>'.repeat(500) + '</plist>';
  assert.throws(() => parseAppleXML(deep), /malformed|No songs found/i);

  assert.throws(() => parseM3U(''), /empty/i);
  assert.throws(() => parseM3U('#EXTM3U\n'), /No songs found/i);

  assert.throws(() => detectAndParse('mix.csv', ''), /empty/i);
  assert.throws(() => detectAndParse('mix.json', '{oops'), /not valid JSON/i);
});

test('MM008 lyricsKey distinguishes tracks and normalises variants', () => {
  const a = lyricsKey('Believer', 'Imagine Dragons', 204);
  assert.equal(a, lyricsKey('Believer', 'Imagine Dragons', 204));
  assert.notEqual(a, lyricsKey('Believer', 'Someone Else', 204));
  assert.notEqual(a, lyricsKey('Thunder', 'Imagine Dragons', 204));
  assert.notEqual(a, lyricsKey('Believer', 'Imagine Dragons', 90));
});

test('lyrics parser sanity (synced + plain)', () => {
  const synced = parseLyrics('[00:01.00] first\n[00:05.50] second');
  assert.equal(synced.length, 2);
  assert.equal(synced[1].time, 5.5);
  assert.equal(parseLyrics(''), null);
  assert.equal(parseLyrics(null), null);
});

test('word-by-word: estimated timings balanced, capped sung span', () => {
  const lines = parseLyrics('[00:10.00] Only love never hesitates\n[00:14.00] next line here');
  const w = lines[0].words;
  assert.equal(w.length, 4);
  assert.equal(w[0].start, 10);
  assert.ok(w[3].end < 14 && w[3].end > 12); // gap holds last word, no slow stretch
  const rep = parseLyrics('[00:10.00] love love love love\n[00:14.00] next')[0].words;
  const durs = rep.map((x) => x.end - x.start);
  assert.ok(Math.max(...durs) - Math.min(...durs) < 1e-9); // same word, same duration
  assert.ok(w.every((x) => x.exact === false));
  for (let i = 1; i < w.length; i++) assert.ok(w[i].start >= w[i - 1].end - 1e-9);
});

test('word-by-word: Enhanced LRC tags are exact timings', () => {
  const lines = parseLyrics('[00:10.00] <00:10.00>Only <00:10.60>love <00:11.20>never\n[00:14.00] next');
  const w = lines[0].words;
  assert.deepEqual(w.map((x) => x.text), ['Only', 'love', 'never']);
  assert.deepEqual(w.map((x) => x.start), [10, 10.6, 11.2]);
  assert.ok(w.every((x) => x.exact === true));
  assert.equal(w[0].end, 10.6);
});

test('background vocal lines are marked', () => {
  const lines = parseLyrics('[00:10.00] (ooh ooh)\n[00:14.00] lead line');
  assert.equal(lines[0].vocal, 'background');
  assert.equal(lines[1].vocal, 'lead');
});
