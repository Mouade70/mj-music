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
