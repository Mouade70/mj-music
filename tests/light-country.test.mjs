import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { decode } = await import('../src/types.ts');
const { detectCountryByIp } = await import('../src/engine/profile.ts');
const { detectAndParse } = await import('../src/engine/importer.ts');

test('decode: numeric, hex and double-encoded entities', () => {
  assert.equal(decode('MOUADE Djallel&#x27;s library'), "MOUADE Djallel's library");
  assert.equal(decode('Rock &#39;n&#39; Roll &amp; Co'), "Rock 'n' Roll & Co");
  assert.equal(decode('A &amp;#x27; B'), "A ' B");
  assert.equal(decode('&quot;Hi&quot; &lt;3'), '"Hi" <3');
});
test('import: playlist name entities decoded', () => {
  const out = detectAndParse('x.json', JSON.stringify({
    name: 'Djallel&#x27;s library',
    tracks: [{ title: 'A&#x27;B', artist: 'C &amp; D' }],
  }));
  assert.equal(out.name, "Djallel's library");
  assert.equal(out.items[0].title, "A'B");
  assert.equal(out.items[0].artist, 'C & D');
});
test('country by IP: ipapi, ipwho fallback, timezone fallback', async () => {
  const ok = async () => ({ ok: true, json: async () => ({ country_code: 'DZ' }) });
  assert.equal(await detectCountryByIp(ok), 'dz');
  let n = 0;
  const second = async () => (++n === 1
    ? { ok: false, json: async () => ({}) }
    : { ok: true, json: async () => ({ success: true, country_code: 'FR' }) });
  assert.equal(await detectCountryByIp(second), 'fr');
  const down = async () => { throw new Error('offline'); };
  assert.ok(typeof await detectCountryByIp(down) === 'string');
});
test('light theme + theme-color guards', () => {
  const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(css, /\.btn\.btn-primary\{background:var\(--accent-fill\);color:#fff/);
  assert.match(css, /--glass-bg:rgba\(250,250,250,\.82\)/);
  assert.match(app, /theme === 'dark' \? '#000000' : '#ffffff'/);
  assert.doesNotMatch(app, /theme-color[^\n]*#FA2D48/);
});
