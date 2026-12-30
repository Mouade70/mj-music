import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const { detectIpCountryCode, detectCountryByIp, flagUrl } = await import('../src/engine/profile.ts');

test('IP country accepts any ISO code, not just the picker list', async () => {
  // Poland is not in COUNTRIES: the old lookup rejected it and the
  // admin saw 'global'/blank for most of the world.
  const pl = async () => ({ ok: true, json: async () => ({ country: 'PL' }) });
  assert.equal(await detectIpCountryCode(pl), 'pl');
  assert.equal(flagUrl('pl'), 'https://flagcdn.com/w40/pl.png');
  // ...but the signup picker still only gets listed codes / a guess.
  const picked = await detectCountryByIp(pl);
  assert.notEqual(picked, 'pl');
  const down = async () => { throw new Error('offline'); };
  assert.equal(typeof await detectIpCountryCode(down), 'string');
});

test('device recording: per-account throttle, retries, auth-entry hook', () => {
  const sb = read('src/engine/supabase.ts');
  // Throttle keyed by userId (a new account on the same browser
  // within 5 min of the previous one used to never be recorded).
  assert.match(sb, /deviceRecordedAt = new Map/);
  assert.match(sb, /deviceRecordedAt\.set\(userId, Date\.now\(\)\)/);
  assert.doesNotMatch(sb, /lastDeviceRecordAt/);
  // Retry loop, success-only throttle, session-change guard.
  assert.match(sb, /attempt < 3/);
  assert.match(sb, /stillMe/);
  // Profile mirror verifies a row changed and creates it if missing.
  assert.match(sb, /if \(!rows\[0\] && stillMe\(\)\)/);
  // Every auth entry records (signup/verify/signin/reset/Google).
  assert.ok((sb.match(/afterAuth\(\)/g) || []).length >= 6);
  assert.match(sb, /await fetchMyProfile\(\)\.catch/);
  assert.match(sb, /await recordMyDevice\(true\)/);
});

test('profile creation: metadata country, re-read after ignore-duplicates', () => {
  const sb = read('src/engine/supabase.ts');
  assert.match(sb, /country: session\.country \|\| 'global'/);
  assert.doesNotMatch(sb, /name: session\.name \|\| '', country: 'global'/);
  // ignore-duplicates [] (trigger won the race) re-reads the row
  // instead of returning null for a brand-new account.
  assert.match(sb, /resolution=ignore-duplicates[\s\S]*?if \(!rows\[0\]\)\s*\n\s*rows = await rest/);
  const gate = read('src/components/AuthGate.tsx');
  assert.match(gate, /recordMyDevice\(true\)/);
  assert.match(gate, /updateMyProfile/);
});

test('admin list is light: parallel reads + counts RPC, no full libraries', () => {
  const sb = read('src/engine/supabase.ts');
  assert.match(sb, /\/rpc\/admin_library_counts/);
  assert.match(sb, /Promise\.all\(\[\s*\n\s*rest<\(ProfileRow/);
  // Heavy fallback only, scoped to listed ids.
  assert.match(sb, /user_id=in\.\(\$\{ids\.join\(','\)\}\)/);
  assert.doesNotMatch(sb, /'\/libraries\?select=user_id,playlists,favorites,history,taste&limit=200'/);
  // Explicit profile columns with pre-migration fallback.
  assert.match(sb, /select=id,email,name,country,avatar_url,role,banned,ban_reason,ip_country,last_seen_at,last_platform,created_at/);
});

test('admin panel: race guard, live poll, no double refetch on ban/role', () => {
  const acc = read('src/components/Account.tsx');
  assert.match(acc, /refreshSeq/);
  assert.match(acc, /seq !== refreshSeq\.current/);
  assert.match(acc, /setInterval\(poll, 30_000\)/);
  assert.doesNotMatch(acc, /setUsers\(await adminListUsers\(\)\)/);
});

test('migration: columns, trigger, profile backfill, counts RPC', () => {
  const sql = read('supabase/admin-data-flow.sql');
  for (const needle of [
    'profiles add column if not exists ip_country',
    'profiles add column if not exists last_seen_at',
    'profiles add column if not exists last_platform',
    'user_devices add column if not exists ip_country',
    'user_devices add column if not exists platform',
    'create trigger on_auth_user_created',
    'left join public.profiles p on p.id = u.id',
    'where p.id is null',
    'function public.admin_library_counts()',
    'jsonb_array_length(l.playlists)',
    'if not public.is_admin() then',
    'grant execute on function public.admin_library_counts() to authenticated',
  ]) assert.ok(sql.includes(needle), needle);
  assert.doesNotMatch(sql, /service_role/);
});
