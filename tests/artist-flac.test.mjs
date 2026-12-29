import './ts-loader.mjs';
import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const { orderByOfficialTop } = await import('../src/engine/registry.ts');
const { parseFlacStreamInfo, pcm16Chunk, decimationStep, wavBlob, isFlacFile } = await import('../src/engine/flac.ts');

test('artist top songs ordered by official most-listened list', () => {
  const tracks=[{title:'Oh My God'},{title:'Skyfall'},{title:'Unknown Cut'},{title:'Easy On Me'}];
  const top=[{title:'Skyfall'},{title:'Easy On Me'},{title:'Rolling in the Deep'},{title:'Oh My God'}];
  assert.deepEqual(orderByOfficialTop(tracks,top).map(t=>t.title),
    ['Skyfall','Easy On Me','Oh My God','Unknown Cut']);
  const saavn=read('../src/engine/saavn.ts'), reg=read('../src/engine/registry.ts'), app=read('../src/App.tsx');
  assert.match(reg,/artist\/\$\{record\.deezerId\}\/top/); // Deezer most-listened
  assert.match(reg,/entity=song&limit=100/); // iTunes popularity fallback
  assert.match(saavn,/knownTitles/); // same-name junk cannot rank
  assert.match(saavn,/official:/); // discography albums always openable
  assert.match(app,/DiscographyGrid/);
  assert.match(app,/showAllTop/);
});

test('flac streaminfo + wav transcode helpers', async () => {
  // Minimal STREAMINFO: 44100Hz stereo 16-bit, 132300 samples (3s)
  const b=new Uint8Array(42); b.set([0x66,0x4c,0x61,0x43]); b[7]=34;
  const sr=44100,total=132300,o=8;
  b[o+10]=sr>>12; b[o+11]=(sr>>4)&0xff; b[o+12]=((sr&0xf)<<4)|((2-1)<<1);
  b[o+13]=((16-1)<<4)|((total/2**32)&0xf);
  b[o+14]=(total>>24)&0xff; b[o+15]=(total>>16)&0xff; b[o+16]=(total>>8)&0xff; b[o+17]=total&0xff;
  assert.deepEqual(parseFlacStreamInfo(b),
    {sampleRate:44100,channels:2,bitsPerSample:16,totalSamples:132300,duration:3});
  assert.equal(decimationStep(96000),2); assert.equal(decimationStep(44100),1);
  const {pcm,phase}=pcm16Chunk([new Float32Array([0,0.5,-0.5,1]),new Float32Array([1,-1,0,0.25])],2,0);
  assert.deepEqual([...pcm],[0,32767,-16383,0]); assert.equal(phase,0);
  const wav=wavBlob([pcm],48000,2); const buf=Buffer.from(await wav.arrayBuffer());
  assert.equal(buf.toString('ascii',0,4),'RIFF'); assert.equal(buf.readUInt32LE(24),48000);
  assert.ok(isFlacFile('song.FLAC','')); assert.ok(!isFlacFile('song.mp3','audio/mpeg'));
  const local=read('../src/engine/local.ts');
  assert.match(local,/transcodeFlacToWav/);
  assert.match(local,/parseFlacStreamInfo/); // import never rejects FLAC
  assert.match(local,/playBlob/); // transcoded copy cached
});
