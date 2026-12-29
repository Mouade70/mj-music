import './ts-loader.mjs';
import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');
const { parseIntent, withDeadline, dedupeAcrossSources } = await import('../src/engine/search.ts');
const { transliterateArabic, queryVariants } = await import('../src/engine/text.ts');
const ref=(title,artist,source='itunes')=>({title,artist,cover:'',duration:200,explicit:'unknown',source});

test('intent: artist+song either order, artist only, song only',()=>{
  const refs=[ref('Hello','Adele'),ref('Hello','Adele','deezer'),ref('Set Fire to the Rain','Adele')];
  assert.deepEqual(parseIntent('adele hello',refs),{kind:'artist-song',artist:'Adele',title:'Hello'});
  assert.deepEqual(parseIntent('hello adele',refs),{kind:'artist-song',artist:'Adele',title:'Hello'});
  assert.equal(parseIntent('adele',refs).kind,'artist');
  assert.equal(parseIntent('believer',[ref('Believer','Imagine Dragons')]).kind,'song');
  assert.equal(parseIntent('xyzzy plugh',refs).kind,'generic');
});

test('arabic known songs + stopword/accent variants',()=>{
  assert.equal(transliterateArabic('تملي معاك'),'Tamally Maak');
  assert.equal(transliterateArabic('نور العين'),'Nour El Ain');
  assert.ok(queryVariants('dernière danse').includes('derniere danse'));
  assert.ok(queryVariants('اغاني راي').some(v=>v.includes('rai')||v.includes('راي')));
});

test('dedupe same recording drifted duration, live stays separate',()=>{
  const t=(id,title,duration)=>({id,source:'saavn',sourceId:id,title,artist:'Imagine Dragons',cover:'',duration,playCount:1000});
  const out=dedupeAcrossSources([t('a','Believer',204),t('b','Believer',215),t('c','Believer (Live)',240)]);
  assert.equal(out.length,2);
});

test('deadline fallback',async()=>{
  assert.equal(await withDeadline(new Promise(r=>setTimeout(()=>r(1),50)),5,9),9);
  assert.equal(await withDeadline(Promise.resolve(3),1000,9),3);
});

test('search v2 wiring: MB+LB refs, deadlines, intent boost, cache',()=>{
  const s=read('../src/engine/search.ts');
  assert.match(s,/searchMusicBrainzRefs/);
  assert.match(s,/listenbrainzTopRecordings/);
  assert.match(s,/withDeadline\(\s*filterToRegistry/);
  assert.match(s,/intentBoost/);
  assert.match(s,/searchCache/);
  assert.match(s,/needArt/);
});
