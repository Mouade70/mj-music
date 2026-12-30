import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './ts-loader.mjs';
const ld = await import('../src/engine/lowdata.ts');
const art = await import('../src/engine/artwork.ts');
const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('low-data: connection classification (saveData/effectiveType/downlink/rtt/offline)', () => {
  assert.equal(ld.classifyConnection({ saveData: true, effectiveType: '4g', downlink: 10 }).reason, 'save-data');
  assert.equal(ld.classifyConnection({ effectiveType: 'slow-2g' }).slow, true);
  assert.equal(ld.classifyConnection({ effectiveType: '2g', downlink: 0.1 }).slow, true);
  assert.equal(ld.classifyConnection({ effectiveType: '4g', downlink: 0.5 }).slow, true);
  assert.equal(ld.classifyConnection({ effectiveType: '3g', downlink: 1.0 }).slow, true);
  assert.equal(ld.classifyConnection({ effectiveType: '3g', downlink: 2.5, rtt: 200 }).slow, false);
  assert.equal(ld.classifyConnection({ effectiveType: '4g', downlink: 10, rtt: 50 }).slow, false);
  assert.equal(ld.classifyConnection(null, false).reason, 'offline');
  assert.equal(ld.classifyConnection(null).slow, false);
  assert.equal(ld.classifyConnection({ effectiveType: '4g' }).slow, false);
});

test('low-data: auto/on/off resolution', () => {
  const slow = { effectiveType: '2g' };
  const fast = { effectiveType: '4g', downlink: 10 };
  assert.deepEqual(ld.resolveLowData('auto', slow), { active: true, reason: 'slow-connection' });
  assert.deepEqual(ld.resolveLowData('auto', fast), { active: false, reason: null });
  assert.deepEqual(ld.resolveLowData('auto', fast, true), { active: true, reason: 'runtime' });
  assert.deepEqual(ld.resolveLowData('on', fast), { active: true, reason: 'manual' });
  assert.deepEqual(ld.resolveLowData('off', slow, true), { active: false, reason: null });
});

test('low-data: quality cap 96 + light artwork tiers', () => {
  assert.equal(ld.capQuality('320kbps', true), '96kbps');
  assert.equal(ld.capQuality('160kbps', true), '96kbps');
  assert.equal(ld.capQuality('320kbps', false), '320kbps');
  assert.equal(ld.lightArtPx(160, true), 96);
  assert.equal(ld.lightArtPx(400, true), 200);
  assert.equal(ld.lightArtPx(800, true), 320);
  assert.equal(ld.lightArtPx(800, false), 800);
});

test('low-data: runtime slow-fetch evidence flips auto on, fast fetches decay it', () => {
  ld.resetLowDataForTests('auto');
  assert.equal(ld.isLowDataActive(), false);
  ld.noteFetchTiming(4000); // one hit: not enough
  assert.equal(ld.isLowDataActive(), false);
  ld.noteFetchTiming(4200); // second hit: on
  assert.equal(ld.isLowDataActive(), true);
  assert.equal(ld.getLowDataState().reason, 'runtime');
  assert.equal(ld.shouldPrefetch(), false);
  assert.equal(ld.effectiveQuality('320kbps'), '96kbps');
  ld.noteFetchTiming(300); ld.noteFetchTiming(300); // decay back off
  assert.equal(ld.isLowDataActive(), false);
  ld.noteFetchTiming(9000); // one very slow fetch/stall is enough
  assert.equal(ld.isLowDataActive(), true);
  ld.resetLowDataForTests('off');
  ld.noteFetchTiming(9000); // manual off ignores runtime evidence
  assert.equal(ld.isLowDataActive(), false);
  ld.resetLowDataForTests('auto');
});

test('low-data: sizedArt serves light tiers while active, full size otherwise', () => {
  const apple = 'https://is1-ssl.mzstatic.com/a/1000x1000bb.jpg';
  const saavn = 'https://c.saavncdn.com/048/X-500x500.jpg';
  ld.resetLowDataForTests('off');
  assert.match(art.sizedArt(apple, 800), /800x800bb/);
  ld.resetLowDataForTests('on');
  assert.match(art.sizedArt(apple, 800), /320x320bb/);
  assert.match(art.sizedArt(apple, 160), /96x96bb/);
  assert.match(art.sizedArt(apple, 400), /200x200bb/);
  assert.match(art.sizedArt(saavn, 800), /-150x150\.jpg/); // never the 500 variant
  ld.resetLowDataForTests('auto');
});

test('low-data: wiring — store cap/preload/stall, prefetch gate, settings, lite surfaces', () => {
  const store = read('src/store.ts');
  assert.match(store, /cappedCandidates/);
  assert.match(store, /\['96kbps', '48kbps', '12kbps'\]/);
  assert.match(store, /never prefetch the next network stream/);
  assert.match(store, /notePlaybackStall/);
  assert.match(store, /lowDataMode/);
  // No uncapped stream resolution left in the store.
  assert.doesNotMatch(store, /streamFor\((track|fresh|next|t), get\(\)\.quality\)/);
  assert.match(read('src/engine/swr.ts'), /shouldPrefetch\(\)/);
  const app = read('src/App.tsx');
  assert.match(app, /t\.lowData/);
  assert.match(app, /\['auto', t\.lowDataAuto\], \['on', t\.lowDataOn\], \['off', t\.off\]/);
  assert.match(app, /low-data-chip/);
  assert.match(app, /s\.effectiveQuality/);
  assert.match(app, /alignment downloads \+ decodes/);
  const styles = read('src/styles.css');
  assert.match(styles, /html\.mj-lite \*/);
  assert.match(styles, /backdrop-filter:none!important/);
  assert.match(styles, /html\.mj-lite \.np-bg\{filter:brightness/);
  assert.match(read('src/components/anim.tsx'), /mj-lottie-static/);
  assert.match(read('src/Glass.tsx'), /getLowDataState\(\)\.lite/);
  assert.match(read('src/main.tsx'), /initLowData\(\)/);
  assert.match(read('index.html'), /mj-low-data/);
  assert.match(read('src/engine/artwork.ts'), /isLowDataActive\(\) && t\.cover/);
});
