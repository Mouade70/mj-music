import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const { canonicalTrackKey } = await import('../src/engine/text.ts');
const { dedupe } = await import('../src/engine/saavn.ts');
const { dedupeAcrossSources } = await import('../src/engine/search.ts');
const { rangeNotSatisfiableDecision, parseUnsatisfiableRange, sniffAudioType, exportFilename } =
  await import('../src/engine/downloads.ts');
const { isVerifiedArtist, hasRecordingProof } = await import('../src/engine/originals.ts');
const { inDiscography, REGISTRY_MAX_ARTISTS_PER_BATCH, REGISTRY_MAX_DISCOGRAPHY } =
  await import('../src/engine/registry.ts');
const { sanitizeTrackForShare } = await import('../src/engine/collab.ts');
const { parseLyrics, LYRICS_MAX_LINES } = await import('../src/engine/lyrics.ts');
const { StreamingWavWriter, FLAC_MAX_OUTPUT_BYTES } = await import('../src/engine/flac.ts');
const { swrWrite, swrPeek, swrClear, swrRevalidate } = await import('../src/engine/swr.ts');
const { librarySyncConflict } = await import('../src/engine/supabase.ts');
const { rateLimit, importLimits } = await import('../api/import.js');

test('arabic dedupe: script and transliteration spellings collide', () => {
  assert.equal(canonicalTrackKey('تملي معاك', 'عمرو دياب'), canonicalTrackKey('Tamally Maak', 'Amr Diab'));
  assert.equal(canonicalTrackKey('نور العين', 'عمرو دياب'), canonicalTrackKey('Nour El Ain', 'Amr Diab'));
  assert.notEqual(canonicalTrackKey('تملي معاك', 'عمرو دياب'), canonicalTrackKey('قصاد عيني', 'عمرو دياب'));
  const mk = (id, title, artist) => ({ id, source: 'saavn', sourceId: id, title, artist, cover: '', duration: 200, playCount: 5 });
  assert.equal(dedupe([mk('a', 'تملي معاك', 'عمرو دياب'), mk('b', 'Tamally Maak', 'Amr Diab')]).length, 1);
  assert.equal(dedupeAcrossSources([
    { ...mk('a', 'نور العين', 'عمرو دياب'), explicit: 'unknown' },
    { ...mk('b', 'Nour El Ain', 'Amr Diab'), source: 'audius', explicit: 'unknown' },
  ]).length, 1);
});

test('downloads 416: incomplete partial is never proof of completion', () => {
  assert.equal(parseUnsatisfiableRange('bytes */4230882'), 4230882);
  assert.equal(rangeNotSatisfiableDecision(4230882, 'bytes */4230882'), 'complete');
  assert.equal(rangeNotSatisfiableDecision(1000, 'bytes */4230882'), 'restart');
  assert.equal(rangeNotSatisfiableDecision(1000, null, undefined), 'restart');
  assert.equal(rangeNotSatisfiableDecision(1000, null, 1000), 'complete');
  assert.equal(rangeNotSatisfiableDecision(1000, 'bytes */900', 1000), 'restart');
  assert.equal(rangeNotSatisfiableDecision(0, 'bytes */0'), 'fail');
});

test('MP4 mismatch: container sniffed from magic bytes, not header', () => {
  const ftyp = new Uint8Array([0,0,0,24, ...'ftypM4A '.split('').map((c) => c.charCodeAt(0))]);
  assert.equal(sniffAudioType(ftyp), 'audio/mp4');
  assert.equal(sniffAudioType(new Uint8Array([0x49,0x44,0x33,4,0,0])), 'audio/mpeg'); // ID3
  assert.equal(sniffAudioType(new Uint8Array([...'fLaC'].map((c) => c.charCodeAt(0)))), 'audio/flac');
  assert.equal(sniffAudioType(new Uint8Array([1,2,3,4])), null);
  assert.match(exportFilename({ artist: 'A', title: 'T' }, 'audio/mpeg'), /\.mp3$/);
});

test('official badge requires named-catalogue proof', () => {
  assert.equal(isVerifiedArtist({ verified: true }), false);
  assert.equal(isVerifiedArtist({ official: true }), false);
  assert.equal(isVerifiedArtist({ artistVerified: true, artistFans: 10_000_000 }), false);
  assert.equal(isVerifiedArtist({ verified: true, verifiedBy: ['audius-verified-account'] }), false);
  assert.equal(isVerifiedArtist({ verified: true, verifiedBy: ['itunes'] }), true);
  assert.equal(isVerifiedArtist({ artistVerified: true, artistSources: ['itunes', 'deezer'] }), true);
  assert.equal(isVerifiedArtist({ artistVerified: true, artistSources: ['deezer'] }), true);
  assert.equal(hasRecordingProof({ verified: true, verifiedBy: ['chart'] }), true);
});

test('registry limits + discography proof', () => {
  assert.ok(REGISTRY_MAX_ARTISTS_PER_BATCH <= 40);
  assert.ok(REGISTRY_MAX_DISCOGRAPHY <= 150);
  assert.equal(inDiscography('Anything', []), false);
  assert.equal(inDiscography('Anything', undefined), false);
  assert.equal(inDiscography('Hello', ['hello']), true);
  const reg = read('src/engine/registry.ts');
  assert.match(reg, /lookupInflight/);
  assert.match(reg, /REGISTRY_MAX_CONCURRENT/);
});

test('share: base64/blob covers never leave the device', () => {
  const base = { id: 'x', source: 'local', sourceId: 'x', title: 'T', artist: 'A', duration: 1 };
  assert.equal(sanitizeTrackForShare({ ...base, cover: 'data:image/jpeg;base64,AAAA' }).cover, '');
  assert.equal(sanitizeTrackForShare({ ...base, cover: 'blob:https://app/1' }).cover, '');
  assert.equal(sanitizeTrackForShare({ ...base, cover: 'https://cdn.example/c.jpg' }).cover, 'https://cdn.example/c.jpg');
  assert.equal(sanitizeTrackForShare({ ...base, cover: `https://x/${'a'.repeat(3000)}` }).cover, '');
});

test('lyrics/FLAC memory caps', async () => {
  const many = Array.from({ length: LYRICS_MAX_LINES + 200 }, (_, i) => `[00:${String(i % 60).padStart(2, '0')}.00] line ${i}`).join('\n');
  assert.ok(parseLyrics(many).length <= LYRICS_MAX_LINES);
  const w = await StreamingWavWriter.create();
  await assert.rejects(w.write(new Int16Array(FLAC_MAX_OUTPUT_BYTES / 2 + 1)), /flac-too-large/);
  await w.abort();
});

test('cache resurrection: cleared SWR entries stay cleared', async () => {
  swrClear();
  let resolveLoad;
  const pending = swrRevalidate('audit-key', () => new Promise((r) => { resolveLoad = r; }));
  swrClear();
  resolveLoad(['late']);
  await pending;
  assert.equal(swrPeek('audit-key'), null);
  swrWrite('audit-key', ['fresh']);
  assert.deepEqual(swrPeek('audit-key').data, ['fresh']);
  swrClear();
});

test('sessions sync conflict detection', () => {
  assert.equal(librarySyncConflict('2026-01-02T00:00:00Z', '2026-01-01T00:00:00Z'), true);
  assert.equal(librarySyncConflict('2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z'), false);
  assert.equal(librarySyncConflict('2026-01-01T00:00:00Z', ''), true);
  assert.equal(librarySyncConflict('', '2026-01-01T00:00:00Z'), false);
  const sb = read('src/engine/supabase.ts');
  assert.match(sb, /mj-supabase-refresh/); // cross-tab lock
  assert.match(sb, /session-changed/);
  const collab = read('src/engine/collab.ts');
  assert.doesNotMatch(collab, /refreshedToken/);
  assert.match(collab, /freshAccessToken/);
});

test('import API rate limit + size caps', () => {
  const now = 1_000_000;
  for (let i = 0; i < importLimits.RATE_MAX; i++) assert.equal(rateLimit('1.2.3.4', now).ok, true);
  const blocked = rateLimit('1.2.3.4', now);
  assert.equal(blocked.ok, false);
  assert.ok(blocked.retryAfter >= 1);
  assert.equal(rateLimit('5.6.7.8', now).ok, true);
  assert.ok(importLimits.MAX_UPSTREAM_BYTES <= 8 * 1024 * 1024);
  assert.ok(importLimits.MAX_URL_CHARS <= 4096);
});

test('banned DB permissions SQL closes every write path', () => {
  const sql = read('supabase/banned-permissions.sql');
  for (const needle of ['not banned', 'libraries_delete_own', 'avatars_delete_own',
    'shared_tracks_insert', 'shared_playlists_insert', 'user_devices_insert_own',
    'join_shared_playlist', 'is_banned()', 'shared_tracks_cover_url'])
    assert.ok(sql.includes(needle), needle);
});

test('security headers + TS strictness', () => {
  const vercel = JSON.parse(read('vercel.json'));
  const all = vercel.headers.find((h) => h.source === '/(.*)');
  const keys = all.headers.map((h) => h.key);
  for (const k of ['Content-Security-Policy', 'Strict-Transport-Security',
    'X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'Permissions-Policy'])
    assert.ok(keys.includes(k), k);
  assert.match(read('tsconfig.app.json'), /"strict": true/);
  assert.match(read('tsconfig.node.json'), /"strict": true/);
});

test('source timeouts, ImageBitmap close, event cleanup, playback races', () => {
  for (const f of ['src/engine/importer.ts', 'src/engine/related.ts', 'src/engine/tunemymusic.ts',
    'src/engine/align.ts', 'src/engine/collab.ts', 'src/engine/supabase.ts'])
    assert.match(read(f), /fetchWithTimeout/, f);
  assert.match(read('src/engine/local.ts'), /bmp\.close\(\)/);
  assert.match(read('src/App.tsx'), /bmp\.close\(\)/);
  const db = read('src/db.ts');
  assert.match(db, /EVENTS_MAX_ROWS/);
  assert.match(db, /pruneEvents/);
  const store = read('src/store.ts');
  assert.match(store, /endedForToken/);
  assert.match(store, /loadedmetadata', restore/);
});
