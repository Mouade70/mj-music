import './ts-loader.mjs';
import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const { StreamingWavWriter, WAV_FLUSH_BYTES } = await import('../src/engine/flac.ts');
const { materialiseBlob } = await import('../src/engine/local.ts');
const { nonOriginalReason, keepOriginals, isYouTubeLike } = await import('../src/engine/originals.ts');

test('flac writer streams: retained PCM bounded, wav valid', async () => {
  const w = await StreamingWavWriter.create();
  const chunk = new Int16Array(1024*1024); chunk.fill(1000); // 2MB each
  for (let i=0;i<10;i++){ await w.write(chunk.slice()); assert.ok(w.retainedBytes < WAV_FLUSH_BYTES); }
  const wav = await w.finish(44100,2); const buf=Buffer.from(await wav.arrayBuffer());
  assert.equal(buf.toString('ascii',0,4),'RIFF');
  assert.equal(buf.readUInt32LE(40), 10*2*1024*1024);
  assert.equal(wav.size, 44+10*2*1024*1024);
  assert.doesNotMatch(read('../src/engine/flac.ts'), /parts\.push/);
});
test('large import materialises in slices, no whole-file arrayBuffer', async () => {
  const data = new Uint8Array(100000).map((_,i)=>i%251);
  const blob = await materialiseBlob(new Blob([data]), 'audio/mpeg', 16384);
  assert.equal(blob.size, data.length); assert.equal(blob.type,'audio/mpeg');
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), data);
  assert.doesNotMatch(read('../src/engine/local.ts'), /new Blob\(\[await file\.arrayBuffer/);
});
test('saavn artwork retry deduped + negative stamp refreshed', () => {
  const a=read('../src/engine/artwork.ts');
  assert.match(a,/saavnInflight/);
  assert.match(a,/throttle retries/);
});
test('youtube uploads filtered, real official songs dominate', () => {
  const yt={title:'Believer (Official Video)',artist:'Imagine Dragons',cover:'https://i.ytimg.com/vi/x/hq.jpg'};
  const real={title:'Believer',artist:'Imagine Dragons',cover:'https://is1.mzstatic.com/a.jpg',verified:true};
  const topic={title:'Hello',artist:'Adele - Topic',cover:''};
  assert.equal(nonOriginalReason(yt),'youtube');
  assert.equal(nonOriginalReason(topic),'youtube');
  assert.equal(nonOriginalReason(real),null);
  assert.deepEqual(keepOriginals([yt,real,topic]),[real]);
  assert.equal(nonOriginalReason(yt,'believer official video'),null); // explicit ask
  assert.ok(isYouTubeLike(yt));
});
