import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const account = readFileSync(new URL('../src/components/Account.tsx', import.meta.url), 'utf8');
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
test('settings UI has no developer/API surfaces', () => {
  for (const bad of ['Last.fm', 'API key', 'anon', 'service_role', 'Project URL', 'Connect Supabase', 'mj-lastfm-key'])
    assert.ok(!account.includes(bad), bad);
  assert.ok(!app.includes("sourceName"), 'search must not name backend sources');
});
test('admin panel only renders for admins', () => {
  assert.match(account, /me\?\.role === 'admin'/);
});

const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
test('settings is an iOS list with separate sub-screens and back', () => {
  for (const screen of ['account', 'profile', 'appearance', 'playback', 'lyrics', 'downloads', 'library', 'about'])
    assert.ok(app.includes(`'${screen}'`), screen);
  assert.match(app, /settings-nav-row/);
  assert.match(app, /settings-back/);
  assert.match(app, /open\('main'\)/);
});
test('palette is black/white/neutral grey/red #FA2D48 only', () => {
  for (const hex of styles.match(/#[0-9a-fA-F]{3,8}\b/g) || []) {
    let h = hex.slice(1);
    if (h.length === 3) h = [...h].map((c) => c + c).join('');
    if (h.length !== 6) continue;
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
    assert.ok((r === g && g === b) || h.toUpperCase() === 'FA2D48', hex);
  }
  for (const m of styles.matchAll(/rgba?\((\d+),(\d+),(\d+)/g)) {
    const [r, g, b] = m.slice(1).map(Number);
    assert.ok((r === g && g === b) || (r === 250 && g === 45 && b === 72), m[0]);
  }
});
test('country flag is an image, never a flag emoji', () => {
  assert.match(app, /CountryFlag/);
  assert.match(account, /flagUrl\(country\)/);
  assert.ok(!/[\u{1F1E6}-\u{1F1FF}]/u.test(app + account), 'regional-indicator emoji');
});
