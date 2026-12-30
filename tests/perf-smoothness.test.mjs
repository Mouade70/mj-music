import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const i18n = await import('../src/i18n.ts');
const ld = await import('../src/engine/lowdata.ts');
const swr = await import('../src/engine/swr.ts');

test('perf: non-en/ar dictionaries are lazy chunks, ensureLang loads real strings', async () => {
  const src = read('src/i18n.ts');
  assert.doesNotMatch(src, /^import .*locales\//m);
  assert.match(src, /import\('\.\/locales\/fr-de-es'\)/);
  assert.match(src, /import\('\.\/locales\/ru-uk-zh-ja'\)/);
  assert.equal(i18n.isLangLoaded('en'), true);
  assert.equal(i18n.isLangLoaded('ar'), true);
  assert.equal(i18n.isLangLoaded('fr'), false);
  let notified = 0;
  const off = i18n.subscribeLang(() => { notified++; });
  const fr = await i18n.ensureLang('fr');
  off();
  assert.equal(i18n.isLangLoaded('fr'), true);
  assert.equal(fr, i18n.T.fr);
  assert.notEqual(fr.listenNow, i18n.T.en.listenNow); // real French, not fallback
  assert.ok(notified >= 1);
  // Dedupe / no-op once loaded.
  assert.equal(await i18n.ensureLang('fr'), fr);
  const ja = await i18n.ensureLang('ja');
  assert.notEqual(ja.listenNow, i18n.T.en.listenNow);
  // App wires loading + re-render.
  const app = read('src/App.tsx');
  assert.match(app, /ensureLang\(lang\)/);
  assert.match(app, /subscribeLang/);
});

test('perf: YTM/Invidious/lottie-JSON are dynamic, not first-paint imports', () => {
  for (const f of ['src/store.ts', 'src/engine/saavn.ts', 'src/engine/search.ts']) {
    const s = read(f);
    assert.doesNotMatch(s, /^import \{[^}]*\} from '\.\/ytmusic'/m, f);
    assert.doesNotMatch(s, /^import \{[^}]*\} from '\.\/engine\/ytmusic'/m, f);
    assert.doesNotMatch(s, /^import \{[^}]*\} from '\.\/engine\/invidious'/m, f);
  }
  assert.match(read('src/store.ts'), /import\('\.\/engine\/ytmusic'\)/);
  assert.match(read('src/store.ts'), /import\('\.\/engine\/invidious'\)/);
  const anim = read('src/components/anim.tsx');
  assert.doesNotMatch(anim, /^import \w+Anim from/m);
  assert.match(anim, /import\('\.\/anim\/music\.json'\)/);
  // Already-lazy heavy screens stay lazy.
  const app = read('src/App.tsx');
  for (const name of ['Legal', 'Collab', 'Wizard', 'Account'])
    assert.match(app, new RegExp(`lazy\\(\\(\\) => import\\('\\./components/${name}'\\)`));
  // Lazy chunks are not SW-precached at install time.
  const vite = read('vite.config.ts');
  for (const pat of ['fr-de-es-', 'ru-uk-zh-ja-', 'ytmusic-', 'invidious-', 'lottie_light-', 'flac-', 'Legal-', 'Collab-', 'Wizard-'])
    assert.ok(vite.includes(pat), pat);
});

test('perf: prefetch budget — swrWarm caps concurrency at 2, drops excess', async () => {
  swr.swrClear();
  let started = 0;
  const slow = () => new Promise((r) => { started++; setTimeout(() => r([started]), 30); });
  for (let i = 0; i < 6; i++) swr.swrWarm(`warm:${i}`, 60_000, slow);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(started, swr.PREFETCH_MAX_CONCURRENT);
  await new Promise((r) => setTimeout(r, 60));
  // Slots free again after completion.
  swr.swrWarm('warm:after', 60_000, slow);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(started, swr.PREFETCH_MAX_CONCURRENT + 1);
  await new Promise((r) => setTimeout(r, 50));
  swr.swrClear();
});

test('perf: idle prefetch is capped/staggered, next-track preload deferred', () => {
  const app = read('src/App.tsx');
  assert.doesNotMatch(app, /radio-stations:\$\{lang\}`.*swrWarm|swrWarm\(`radio-stations/);
  assert.match(app, /Prefetch budget/);
  const store = read('src/store.ts');
  assert.match(store, /schedulePreloadNext\(get, track\)/);
  assert.doesNotMatch(store, /^ {4}preloadNext\(get\);$/m);
  assert.match(store, /duration - audio\.currentTime < 45/);
});

test('perf: low-end classification + native blur/animation cuts', () => {
  assert.equal(ld.isLowEndSpecs(2, 8), true);
  assert.equal(ld.isLowEndSpecs(8, 2), true);
  assert.equal(ld.isLowEndSpecs(4, 4), true); // budget phone -> lite
  assert.equal(ld.isLowEndSpecs(8, 4), false); // mid phone stays full
  assert.equal(ld.isLowEndSpecs(8, 8), false);
  assert.equal(ld.isLowEndSpecs(0, 0), false); // unknown != low-end
  const glass = read('src/Glass.tsx');
  assert.match(glass, /native \? 12 : 22/);
  assert.match(glass, /displacementScale=\{native \? 0 : 54\}/);
  const css = read('src/white-edge.css');
  assert.match(css, /\.native-app \.tabbar[\s\S]*?blur\(14px\)/);
  assert.match(css, /\.native-app \.np-bg,\.native-app \.now-bg\{animation:none\}/);
  assert.match(read('index.html'), /cores <= 4 && mem > 0 && mem <= 4/);
});

test('perf: artwork tiers + hero priority, Capacitor splash, WebView accel', () => {
  const app = read('src/App.tsx');
  assert.match(app, /\['card-art', 320\]/);
  assert.match(app, /\['collage-cell', 200\]/);
  assert.match(app, /className\.includes\('np-art'\)/);
  assert.doesNotMatch(app, /const hero = px >= 600/);
  const cap = read('capacitor.config.ts');
  assert.match(cap, /launchShowDuration: 250/);
  assert.match(cap, /fadeOutDuration: 150/);
  const main = read('android/app/src/main/java/app/mjmusic/android/MainActivity.java');
  assert.match(main, /FLAG_HARDWARE_ACCELERATED/);
  assert.match(main, /MIXED_CONTENT_NEVER_ALLOW/);
  assert.match(main, /LAYER_TYPE_HARDWARE/);
});
