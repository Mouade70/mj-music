import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const {
  isAudioFile, localTrackId, filenameMeta,
  parseId3v2, parseId3v1, parseFlac, parseOgg, parseMp4, parseWav,
} = await import('../src/engine/local.ts');
const { fmtTime } = await import('../src/types.ts');
const { cleanVideoTitle } = await import('../api/import.js');

const enc = new TextEncoder();
function concat(...parts) {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
const u32be = (n) => new Uint8Array([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]);
const u32le = (n) => new Uint8Array([n & 255, (n >>> 8) & 255, (n >>> 16) & 255, (n >>> 24) & 255]);

test('local: audio file detection + stable id + filename meta', () => {
  for (const n of ['rain.mp3', 'a.M4A', 'b.wav', 'c.ogg', 'd.flac', 'e.opus'])
    assert.equal(isAudioFile(n), true, n);
  assert.equal(isAudioFile('cover.jpg'), false);
  assert.equal(isAudioFile('noext', 'audio/mpeg'), true);
  assert.equal(localTrackId('Rain.mp3', 100, 5), localTrackId('rain.mp3', 100, 5));
  assert.notEqual(localTrackId('rain.mp3', 100, 5), localTrackId('rain.mp3', 101, 5));
  assert.deepEqual(filenameMeta('Calm_Artist - Rain Sounds.mp3'),
    { artist: 'Calm Artist', title: 'Rain Sounds' });
  assert.deepEqual(filenameMeta('rain.mp3'), { title: 'rain' });
});

test('local: fmtTime handles long recordings', () => {
  assert.equal(fmtTime(65), '1:05');
  assert.equal(fmtTime(3725), '1:02:05');
  assert.equal(fmtTime(36000), '10:00:00');
});

function id3Frame(id, body) {
  return concat(enc.encode(id), u32be(body.length), new Uint8Array([0, 0]), body);
}
test('local: ID3v2 title/artist/album/cover', () => {
  const text = (s) => concat(new Uint8Array([3]), enc.encode(s));
  const apic = concat(new Uint8Array([3]), enc.encode('image/jpeg'),
    new Uint8Array([0, 3, 0]), new Uint8Array([0xff, 0xd8, 0xff, 0xd9]));
  const frames = concat(
    id3Frame('TIT2', text('Rain Sounds')),
    id3Frame('TPE1', text('Nature')),
    id3Frame('TALB', text('Study')),
    id3Frame('APIC', apic),
  );
  const size = frames.length;
  const header = concat(enc.encode('ID3'), new Uint8Array([3, 0, 0,
    (size >>> 21) & 0x7f, (size >>> 14) & 0x7f, (size >>> 7) & 0x7f, size & 0x7f]));
  const meta = parseId3v2(concat(header, frames));
  assert.equal(meta.title, 'Rain Sounds');
  assert.equal(meta.artist, 'Nature');
  assert.equal(meta.album, 'Study');
  assert.equal(meta.picture.mime, 'image/jpeg');
  assert.equal(meta.picture.data.length, 4);
});

test('local: ID3v1 fallback', () => {
  const tag = new Uint8Array(128);
  tag.set(enc.encode('TAG'), 0);
  tag.set(enc.encode('Old Song'), 3);
  tag.set(enc.encode('Old Artist'), 33);
  const meta = parseId3v1(tag);
  assert.equal(meta.title, 'Old Song');
  assert.equal(meta.artist, 'Old Artist');
});

function vorbisComment(entries) {
  const parts = [u32le(4), enc.encode('test'), u32le(entries.length)];
  for (const e of entries) { const b = enc.encode(e); parts.push(u32le(b.length), b); }
  return concat(...parts);
}
test('local: FLAC vorbis comment + picture block', () => {
  const comment = vorbisComment(['TITLE=Forest Rain', 'ARTIST=Field Rec', 'ALBUM=Night']);
  const block = (type, body, last) => concat(
    new Uint8Array([(last ? 0x80 : 0) | type,
      (body.length >>> 16) & 255, (body.length >>> 8) & 255, body.length & 255]), body);
  const flac = concat(enc.encode('fLaC'),
    block(0, new Uint8Array(34), false), block(4, comment, true));
  const meta = parseFlac(flac);
  assert.equal(meta.title, 'Forest Rain');
  assert.equal(meta.artist, 'Field Rec');
  assert.equal(meta.album, 'Night');
});

test('local: Ogg vorbis comment header', () => {
  const ogg = concat(enc.encode('OggS'), new Uint8Array(20),
    new Uint8Array([3]), enc.encode('vorbis'),
    vorbisComment(['TITLE=Ocean', 'ARTIST=Waves']));
  const meta = parseOgg(ogg);
  assert.equal(meta.title, 'Ocean');
  assert.equal(meta.artist, 'Waves');
});

function atom(type, body) {
  return concat(u32be(body.length + 8), Uint8Array.from(type, (c) => c.charCodeAt(0)), body);
}
test('local: MP4/M4A atoms incl. cover', () => {
  const data = (payload, dataType = 1) =>
    atom('data', concat(u32be(dataType), u32be(0), payload));
  const ilst = atom('ilst', concat(
    atom('\xa9nam', data(enc.encode('Deep Focus'))),
    atom('\xa9ART', data(enc.encode('LoFi Lab'))),
    atom('covr', data(new Uint8Array([1, 2, 3]), 13)),
  ));
  const meta = parseMp4(atom('moov', atom('udta', atom('meta',
    concat(new Uint8Array(4), ilst)))));
  assert.equal(meta.title, 'Deep Focus');
  assert.equal(meta.artist, 'LoFi Lab');
  assert.equal(meta.picture.mime, 'image/jpeg');
  assert.equal(meta.picture.data.length, 3);
});

test('local: WAV INFO chunk', () => {
  const sub = (id, s) => {
    const b = enc.encode(s + '\0');
    return concat(enc.encode(id), u32le(b.length), b, b.length % 2 ? new Uint8Array([0]) : new Uint8Array(0));
  };
  const info = concat(enc.encode('INFO'), sub('INAM', 'Thunder'), sub('IART', 'Storm'));
  const wav = concat(enc.encode('RIFF'), u32le(4 + 8 + info.length), enc.encode('WAVE'),
    enc.encode('LIST'), u32le(info.length), info);
  const meta = parseWav(wav);
  assert.equal(meta.title, 'Thunder');
  assert.equal(meta.artist, 'Storm');
});

test('youtube: title cleaning keeps duration, drops deleted/private', () => {
  assert.deepEqual(
    cleanVideoTitle('Rick Astley - Never Gonna Give You Up (Official Video)', 'Rick Astley', 214),
    { title: 'Never Gonna Give You Up', artist: 'Rick Astley', duration: 214 });
  assert.equal(cleanVideoTitle('[Deleted video]', 'x'), null);
  assert.equal(cleanVideoTitle('[Private video]', 'x'), null);
  assert.deepEqual(cleanVideoTitle('lofi hip hop radio 📚 beats to relax/study to', 'Lofi Girl'),
    { title: 'lofi hip hop radio 📚 beats to relax/study to', artist: 'Lofi Girl' });
});

const { mimeForFile } = await import('../src/engine/local.ts');
import { readFileSync } from 'node:fs';
const readSrc = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('local: canonical MIME from extension (Android picker types are unreliable)', () => {
  assert.equal(mimeForFile('rain.m4a', ''), 'audio/mp4');
  assert.equal(mimeForFile('rain.m4a', 'application/octet-stream'), 'audio/mp4');
  assert.equal(mimeForFile('rain.m4a', 'audio/x-m4a'), 'audio/mp4');
  assert.equal(mimeForFile('a.opus', ''), 'audio/ogg; codecs=opus');
  assert.equal(mimeForFile('a.flac', ''), 'audio/flac');
  assert.equal(mimeForFile('a.mp3', ''), 'audio/mpeg');
  assert.equal(mimeForFile('a.wav', ''), 'audio/wav');
  assert.equal(mimeForFile('a.ogg', ''), 'audio/ogg');
  assert.equal(mimeForFile('a.webm', ''), 'audio/webm');
  assert.equal(mimeForFile('a.aac', ''), 'audio/aac');
  assert.equal(mimeForFile('noext', 'audio/mpeg'), 'audio/mpeg');
});

test('local playback: materialised blob, fresh URL retry, no silent failure', () => {
  const local = readSrc('../src/engine/local.ts');
  const store = readSrc('../src/store.ts');
  // bytes copied into an IDB-owned Blob, not the picker's File object
  assert.match(local, /new Blob\(\[await file\.arrayBuffer\(\)\], \{ type: mime \}\)/);
  assert.doesNotMatch(local, /blob: file,/);
  // unsupported formats rejected at import instead of listing unplayable,
  // except FLAC: phones without native FLAC (Galaxy S10e) transcode via
  // WASM on play, so import accepts it with STREAMINFO duration
  assert.match(local, /if \(!isFlacFile\(file\.name, mime\)\) throw new Error\('unsupported'\)/);
  assert.match(local, /transcodeFlacToWav/);
  // old rows re-wrapped with canonical MIME + readability verified
  assert.match(local, /new Blob\(\[row\.blob\], \{ type: mime \}\)/);
  assert.match(local, /blob\.slice\(0, 1\)\.arrayBuffer\(\)/);
  // EQ unlocked inside the gesture, before IndexedDB awaits
  assert.ok(store.indexOf("ensureGraph({ srcAboutToChange: true });\n  // Local tracks") > 0);
  // local tracks skip the downloads DB
  assert.match(store, /track\.source === 'local'\s*\n?\s*\? await localObjectUrlFor/);
  // play() failure retries with fresh blob URL + crossOrigin dropped
  assert.match(store, /async function playWithRetry/);
  assert.match(store, /localObjectUrlFor\(track\.id, true, audio\.error\?\.code === 4\)/); // FLAC transcode on src-not-supported
  assert.match(store, /audio\.removeAttribute\('crossorigin'\)/);
  // failure surfaces an error instead of stopping silently
  assert.match(store, /error: 'unavailable' \}\);\s*\n\s*setMediaPlaybackState\('none'\);\s*\n\s*\}\s*\n\s*\}\s*\n\s*\/\/ Radio/);
});
