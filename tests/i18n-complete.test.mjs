import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const keysOf = (seg) => new Set([...seg.matchAll(/(?:^|[,{\n]\s*)([A-Za-z][A-Za-z0-9]*):/g)].map((m) => m[1]));

test('all 9 languages have every UI key (no English fallback mixing)', () => {
  const i18n = read('src/i18n.ts');
  const en = keysOf(i18n.split('en: {')[1].split('\n  },\n  ar:')[0]);
  const ar = keysOf(i18n.split('\n  ar: {')[1].split('\n  },\n} as const')[0]);
  assert.deepEqual([...en].filter((k) => !ar.has(k)), []);
  for (const fn of ['src/locales/fr-de-es.ts', 'src/locales/ru-uk-zh-ja.ts']) {
    const s = read(fn);
    for (const name of [...s.matchAll(/export const (\w+)/g)].map((m) => m[1])) {
      const ks = keysOf(s.split(`export const ${name}`)[1].split('export const')[0]);
      assert.deepEqual([...en].filter((k) => !ks.has(k)), [], `${name} missing keys`);
    }
  }
  assert.ok(en.size > 280);
});

test('no ar/en-only UI dictionaries or hardcoded English labels remain', () => {
  const files = ['src/App.tsx', 'src/components/Account.tsx', 'src/components/Collab.tsx',
    'src/components/AuthGate.tsx', 'src/components/Legal.tsx'];
  for (const f of files) {
    const s = read(f);
    assert.doesNotMatch(s, /lang === 'ar' \? L\.ar/, f);
    assert.doesNotMatch(s, />All<\/button>|>Popular<\/button>|>Newest<\/button>/, f);
    assert.doesNotMatch(s, /aria-label="(Main|Verified artist|Up|Down|Next|Previous|Seek)"/, f);
  }
  const i18n = read('src/i18n.ts');
  assert.match(i18n, /localizedTerm/);
  assert.match(i18n, /localizeError/);
  const legal = read('src/legal.ts') + read('src/legal-locales.ts');
  for (const l of ['fr', 'de', 'es', 'ru', 'uk', 'zh', 'ja'])
    assert.match(legal, new RegExp(`export const ${l}`));
});

test('background playback: intent resume, MediaSession position, preload, SW defer', () => {
  const store = read('src/store.ts');
  assert.match(store, /intendedPlaying/);
  assert.match(store, /setPositionState/);
  assert.match(store, /seekbackward/);
  assert.match(store, /preloadNext/);
  assert.match(store, /resumeIfIntended/);
  assert.doesNotMatch(store, /visibilitychange[\s\S]{0,200}audio\.pause\(\)/);
  const main = read('src/main.tsx');
  assert.match(main, /isIntendedPlaying/);
  assert.match(main, /Never reload mid-song/);
});

test('imported library uploads to account: pending flag, merge, manual button', () => {
  const supa = read('src/engine/supabase.ts');
  assert.match(supa, /mj-library-pending/);
  assert.match(supa, /union by track id/);
  const app = read('src/App.tsx');
  assert.match(app, /UploadLibraryButton/);
  assert.match(app, /importSavedToAccount/);
  assert.match(app, /runLibrarySync\(\)/);
  const auth = read('src/components/AuthGate.tsx');
  assert.match(auth, /runLibrarySync/);
});
