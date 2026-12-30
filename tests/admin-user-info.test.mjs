import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('admin shows full name, chosen + IP country, device, last platform use', () => {
  const account = read('src/components/Account.tsx');
  for (const key of ['chosenCountry', 'ipCountry', 'lastUse', 'platformLabel'])
    assert.ok(account.includes(`base.${key}`), key);
  assert.ok(account.includes('u.name || u.email'));
  assert.ok(account.includes('u.lastUseAt'));
  assert.ok(account.includes('u.devices'));
});

test('signup requires full name and a real chosen country', () => {
  const gate = read('src/components/AuthGate.tsx');
  assert.ok(gate.includes('t.fullName'));
  assert.ok(gate.includes("name.trim().length < 2 || !country"));
  assert.ok(gate.includes("filter((c) => c.code !== 'global')"));
});

test('device record stores IP country code + platform, never the IP', () => {
  const sb = read('src/engine/supabase.ts');
  assert.ok(sb.includes('detectIpCountryCode'));
  assert.ok(sb.includes('ip_country: ipCountry'));
  assert.ok(sb.includes('last_platform: platform'));
  assert.ok(sb.includes("return 'Android app'"));
  assert.ok(!/ip_address/.test(sb));
  // Unknown IP country is omitted, never written as ''/'global' over
  // a stored real code.
  assert.ok(sb.includes('...(ipCountry ? { ip_country: ipCountry } : {})'));
  assert.ok(!sb.includes("ip_country: ipCountry || ''"));
});

test('migration adds admin info columns idempotently', () => {
  const sql = read('supabase/admin-user-info.sql');
  for (const col of ['profiles add column if not exists ip_country',
    'profiles add column if not exists last_seen_at',
    'profiles add column if not exists last_platform',
    'user_devices add column if not exists ip_country',
    'user_devices add column if not exists platform'])
    assert.ok(sql.includes(col), col);
});

test('admin card is stacked full width with controls below', () => {
  const account = read('src/components/Account.tsx');
  const css = read('src/admin-info.css');
  assert.ok(account.includes('admin-user-head'));
  assert.ok(account.includes('admin-user-controls'));
  assert.ok(css.includes('flex-direction:column'));
  assert.ok(css.includes('overflow-wrap:anywhere'));
  assert.ok(css.includes('.admin-user-controls .btn-small{flex:1'));
});
