import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

const { downloadKey, downloadTrack, parseContentRange, resumeDecision } =
  await import('../src/engine/downloads.ts');

test('MM004 dedupe key is composite trackId+quality', () => {
  assert.equal(downloadKey('saavn:abc', '160kbps'), downloadKey('saavn:abc', '160kbps'));
  assert.notEqual(downloadKey('saavn:abc', '96kbps'), downloadKey('saavn:abc', '320kbps'));
  assert.notEqual(downloadKey('saavn:abc', '160kbps'), downloadKey('saavn:xyz', '160kbps'));
  assert.notEqual(downloadKey('audius:abc', '160kbps'), downloadKey('saavn:abc', '160kbps'));
});

test('MM004 already-aborted signal rejects without starting a transfer', async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  const track = {
    id: 'saavn:abc',
    source: 'saavn',
    sourceId: 'abc',
    title: 'Song',
    artist: 'Artist',
    cover: '',
    duration: 200,
    streams: { '160kbps': 'https://example.com/a.m4a' },
  };
  await assert.rejects(
    downloadTrack(track, '160kbps', undefined, { signal: ctrl.signal }),
    (err) => err.name === 'AbortError',
  );
});

test('download resume helpers still behave', () => {
  assert.deepEqual(parseContentRange('bytes 100-199/1000'), {
    start: 100,
    end: 199,
    total: 1000,
  });
  assert.equal(parseContentRange(null), null);
  assert.equal(resumeDecision(206, 100, 'bytes 100-199/1000'), 'append');
  assert.equal(resumeDecision(200, 100, null), 'restart');
  assert.equal(resumeDecision(416, 100, null), 'restart'); // 416 without a stated total proves nothing
  assert.equal(resumeDecision(416, 100, 'bytes */100'), 'append'); // stated total == held bytes: complete
  assert.equal(resumeDecision(416, 100, 'bytes */1000'), 'restart'); // incomplete partial
});
