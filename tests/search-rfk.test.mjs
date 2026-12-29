import './ts-loader.mjs';
import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const { cleanArtistName } = await import('../src/engine/text.ts');
const { mapArtist } = await import('../src/engine/saavn.ts');

test('artist name junk cleaned, stylised names kept',()=>{
  assert.equal(cleanArtistName('RFK ]'),'RFK');
  assert.equal(cleanArtistName('RFK ['),'RFK');
  assert.equal(cleanArtistName('  RFK  '),'RFK');
  assert.equal(cleanArtistName('[Alexandros]'),'[Alexandros]');
  assert.equal(cleanArtistName('P!nk'),'P!nk');
});

test('saavn default artist image is missing, not a photo',()=>{
  const a=mapArtist({id:'1',name:'RFK ]',image:[{url:'https://www.jiosaavn.com/_i/3.0/artist-default-music.png'}]});
  assert.equal(a.name,'RFK'); assert.equal(a.cover,'');
});

test('RFK search wiring: track-cover fallback, partial banner with results, error state on zero, songs first, compact shelf',()=>{
  const s=read('../src/engine/search.ts');
  assert.match(s,/own song cover beats/);
  assert.match(s,/primaryArtist\(t\.artist\) === primaryArtist\(a\.name\)/);
  const app=read('../src/App.tsx');
  assert.match(app,/failedSources\.length > 0 && outcome === 'results'/);
  assert.ok(app.indexOf("cat==='all' && res.data.artists") > app.indexOf('filt(res.data.official).length'));
  assert.match(app,/shelf artist-shelf/);
  const css=read('../src/styles.css');
  assert.match(css,/\.shelf \.card\.artist-card\{flex:0 0 96px\}/);
  assert.match(css,/\.shelf\.artist-shelf\{min-height:0\}/);
});
