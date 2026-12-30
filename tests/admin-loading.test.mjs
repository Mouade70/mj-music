import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';

/* Admin "Loading… forever" regression suite.
 * Root cause: fetchMyProfile() re-saved the identical session and
 * saveSession() dispatched 'mj-account' unconditionally, so
 * AccountPanel restarted its refresh DURING the current one; the
 * race guard then abandoned it before the admin list was fetched
 * or adminLoading cleared. Plus: 20s-per-query sequential waits,
 * catch-all fallbacks retrying timed-out queries, unbounded
 * response-body / Web-Lock waits, and no partial/error/retry UI. */

let dispatches = 0;
globalThis.localStorage = {
  _: {},
  getItem(k) { return this._[k] ?? null; },
  setItem(k, v) { this._[k] = v; },
  removeItem(k) { delete this._[k]; },
};
globalThis.window = { dispatchEvent() { dispatches += 1; return true; } };
globalThis.CustomEvent = class { constructor(n) { this.type = n; } };
localStorage.setItem('mj-supabase-session', JSON.stringify({
  accessToken: 'tok', refreshToken: 'ref', expiresAt: Date.now() + 3_600_000,
  userId: 'me', email: 'me@x.com', name: 'Me', avatarUrl: '', country: 'dz',
}));

const resp = (data, status = 200) => ({ ok: status < 300, status, json: async () => data });
const slow = (ms, data, init) => new Promise((resolve, reject) => {
  const t = setTimeout(() => resolve(resp(data)), ms);
  init?.signal?.addEventListener('abort', () => {
    clearTimeout(t);
    reject(init.signal.reason || new Error('abort'));
  }, { once: true });
});

const ME = { id: 'me', email: 'me@x.com', name: 'Me', country: 'dz', avatar_url: '', role: 'admin', banned: false, ban_reason: '', ip_country: 'dz', last_seen_at: null, last_platform: 'web', created_at: '2026-01-01' };
const U2 = { ...ME, id: 'u2', email: 'u2@x.com', name: 'Two', role: 'user' };
let calls = [];
let handler = () => resp({});
globalThis.fetch = async (url, init = {}) => {
  calls.push(String(url));
  return handler(String(url), init);
};
const baseHandler = (over = {}) => (url, init) => {
  if (url.includes('/auth/v1/user')) return resp({ id: 'me', email: 'me@x.com', user_metadata: { name: 'Me', country: 'dz', avatar_url: '' } });
  if (url.includes('/profiles?id=eq.me')) return resp([ME]);
  if (url.includes('/profiles?select=')) return over.profiles ? over.profiles(url, init) : resp([ME, U2]);
  if (url.includes('/user_devices')) return over.devices ? over.devices(url, init) : resp([]);
  if (url.includes('/rpc/admin_library_counts')) return over.rpc ? over.rpc(url, init) : resp([]);
  if (url.includes('/libraries')) return over.libraries ? over.libraries(url, init)
    : resp([{ user_id: 'u2', playlists: [1, 2], favorites: [1], history: [], taste: { strength: 7 } }]);
  return resp({});
};

const sb = await import('../src/engine/supabase.ts');
const { withTimeout } = await import('../src/engine/timeout.ts');

test('withTimeout bounds a hung promise, passes a fast one', async () => {
  await assert.rejects(withTimeout(new Promise(() => {}), 30), /timeout/);
  assert.equal(await withTimeout(Promise.resolve(42), 1000), 42);
});

test('fetchMyProfile does not dispatch mj-account when session unchanged (loop regression)', async () => {
  handler = baseHandler();
  dispatches = 0;
  const p1 = await sb.fetchMyProfile();
  const p2 = await sb.fetchMyProfile();
  assert.equal(p1.role, 'admin');
  assert.equal(p2.role, 'admin');
  // The bug: each call dispatched, restarting AccountPanel's refresh
  // mid-flight so Admin never left "Loading…".
  assert.equal(dispatches, 0);
  assert.equal(sb.cachedMyProfile()?.role, 'admin');
});

test('slow devices + counts degrade to partial, list still returns fast', async () => {
  handler = baseHandler({
    devices: (url, init) => slow(5_000, [], init),
    rpc: (url, init) => slow(5_000, [], init),
  });
  calls = [];
  const started = Date.now();
  const r = await sb.adminListUsersDetailed({ profilesMs: 1_000, devicesMs: 60, countsMs: 60 });
  assert.ok(Date.now() - started < 2_000, 'must not wait on slow devices/counts');
  assert.equal(r.users.length, 2);
  assert.equal(r.partial, true);
  assert.equal(r.devicesOk, false);
  assert.equal(r.countsOk, false);
  // A counts TIMEOUT must not trigger the heavy libraries download.
  assert.equal(calls.some((u) => u.includes('/libraries')), false);
  assert.equal(sb.cachedAdminUsers()?.users.length, 2);
});

test('missing counts RPC (migration not run) uses capped heavy fallback', async () => {
  handler = baseHandler({
    rpc: () => resp({ code: 'PGRST202', message: 'function not found' }, 404),
  });
  const r = await sb.adminListUsersDetailed({ profilesMs: 1_000, devicesMs: 1_000, countsMs: 1_000 });
  assert.equal(r.partial, false);
  assert.equal(r.users.find((u) => u.id === 'u2').playlistCount, 2);
  assert.equal(r.users.find((u) => u.id === 'u2').tasteStrength, 7);
});

test('slow profiles query rejects at its deadline, no fallback retry', async () => {
  handler = baseHandler({ profiles: (url, init) => slow(5_000, [ME], init) });
  calls = [];
  const started = Date.now();
  await assert.rejects(
    sb.adminListUsersDetailed({ profilesMs: 60, devicesMs: 60, countsMs: 60 }),
    /timeout|abort/i,
  );
  assert.ok(Date.now() - started < 2_000);
  // Catch-all fallback used to re-run the timed-out query (2x wait).
  assert.equal(calls.filter((u) => u.includes('/profiles?select=')).length, 1);
});

test('missing-column profiles error still falls back to legacy columns', async () => {
  handler = baseHandler({
    profiles: (url) => (url.includes('ip_country')
      ? resp({ code: '42703', message: 'column profiles.ip_country does not exist' }, 400)
      : resp([ME, U2])),
  });
  const r = await sb.adminListUsersDetailed({ profilesMs: 1_000, devicesMs: 1_000, countsMs: 1_000 });
  assert.equal(r.users.length, 2);
});
