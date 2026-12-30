import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseDevice } from '../src/engine/device.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('device detection: phone/tablet/laptop/desktop, model, OS, browser', () => {
  const iphone = parseDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Version/18.2 Mobile/15E148 Safari/604.1');
  assert.equal(iphone.deviceType, 'phone');
  assert.equal(iphone.os, 'iOS 18.2');
  assert.equal(iphone.browser, 'Safari 18.2');

  // iPadOS desktop UA unmasked by multi-touch
  const ipad = parseDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15', {}, 5);
  assert.equal(ipad.deviceType, 'tablet');
  assert.equal(ipad.model, 'iPad');

  const android = parseDevice('Mozilla/5.0 (Linux; Android 14; SM-S918B Build/UP1A) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36');
  assert.equal(android.deviceType, 'phone');
  assert.equal(android.model, 'SM-S918B');
  assert.equal(android.browser, 'Chrome 131');

  const tablet = parseDevice('Mozilla/5.0 (Linux; Android 13; Pixel Tablet) AppleWebKit/537.36 Chrome/131.0 Safari/537.36');
  assert.equal(tablet.deviceType, 'tablet');

  const win = parseDevice('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0',
    { platformVersion: '15.0.0' }, 0, 1440);
  assert.equal(win.os, 'Windows 11');
  assert.equal(win.browser, 'Edge 131');
  assert.equal(win.deviceType, 'desktop');

  const mac = parseDevice('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15');
  assert.equal(mac.deviceType, 'laptop');
  assert.equal(mac.os, 'macOS 14.5');
});

test('devices table: own write, Admin-only read, cascade delete', () => {
  const sql = read('supabase/devices-account-deletion.sql');
  assert.match(sql, /create table if not exists public\.user_devices/);
  assert.match(sql, /references auth\.users\(id\) on delete cascade/);
  assert.match(sql, /user_devices_admin_read[\s\S]*for select using \(public\.is_admin\(\)\)/);
  assert.match(sql, /user_devices_insert_own[\s\S]*auth\.uid\(\) = user_id/);
  assert.match(sql, /user_devices_update_own/);
  assert.doesNotMatch(sql, /for select using \(auth\.uid\(\) = user_id/);
  const supa = read('src/engine/supabase.ts');
  assert.match(supa, /recordMyDevice/);
  // INSERT then own-row UPDATE on conflict — NOT an upsert, which
  // under RLS needs a SELECT policy non-admins deliberately lack
  // (that silently rejected every ordinary user's device record).
  assert.doesNotMatch(supa, /\/user_devices\?on_conflict=user_id,device_id/);
  assert.match(supa, /isConflict\(e\)/);
  assert.match(supa, /last_seen_at/);
  const account = read('src/components/Account.tsx');
  assert.match(account, /admin-devices/);
  assert.match(account, /base.lastUse/);
});

test('account deletion: email link proof, single-use, no service_role', () => {
  const sql = read('supabase/devices-account-deletion.sql');
  assert.match(sql, /request_account_deletion/);
  assert.match(sql, /delete_my_account/);
  assert.match(sql, /interval '30 minutes'/);
  assert.match(sql, /deletion-confirmation-required/);
  assert.match(sql, /auth\.jwt\(\) ->> 'iat'/);
  assert.match(sql, /delete from storage\.objects/);
  assert.match(sql, /delete from public\.shared_playlist_tracks where added_by = uid/);
  assert.match(sql, /delete from auth\.users where id = uid/);
  assert.match(sql, /revoke all on function public\.delete_my_account\(\) from public, anon/);
  const supa = read('src/engine/supabase.ts');
  assert.match(supa, /create_user: false/);
  assert.match(supa, /email_redirect_to/);
  assert.match(supa, /deletionReadyToConfirm/);
  assert.match(supa, /sessionIssuedAt\(\) <= intent\.requestedAt/);
  assert.doesNotMatch(supa, /service_role['"]?\s*[:=]\s*['"][A-Za-z0-9]/);
  const account = read('src/components/Account.tsx');
  assert.match(account, /DeleteAccountGate/);
  assert.match(account, /deleteAccountSend/);
  assert.match(account, /deleteAccountUnderstand/);
  const legal = read('src/legal.ts') + read('src/legal-locales.ts');
  assert.match(legal, /Delete Account/);
  assert.match(legal, /Only the admin can read these device records/);
  assert.doesNotMatch(legal, /ask the admin to delete the account/);
});

test('responsive: tablet/laptop use the screen, phone untouched', () => {
  const css = read('src/styles.css');
  const layer = css.split('Responsive laptop / iPad layout')[1].split('Dark-mode audit fix')[0];
  assert.ok(layer, 'responsive layer present');
  assert.match(layer, /@media \(min-width:700px\)/);
  assert.match(layer, /@media \(min-width:900px\)/);
  assert.match(layer, /@media \(min-width:1280px\)/);
  assert.match(layer, /\.page\{max-width:1440px/);
  assert.match(layer, /\.dock\{inset-inline-start:calc\(var\(--sidebar-w\) \+ 24px\)/);
  assert.match(layer, /\.dock \.tabrow\{display:none\}/);
  assert.match(layer, /\.page \.rows\{display:grid;grid-template-columns:minmax\(0,1fr\) minmax\(0,1fr\)/);
  // No phone-width rules in the new layer (min-width only).
  assert.doesNotMatch(layer, /@media \(max-width/);
});

test('deletion email: link flow, any device, template has no code', () => {
  const supa = read('src/engine/supabase.ts');
  const tpl = read('docs/supabase-magic-link-deletion-template.html');
  assert.match(tpl, /\{\{ \.ConfirmationURL \}\}/);
  assert.doesNotMatch(tpl.split('-->')[1], /\{\{ \.Token \}\}/);
  assert.match(supa, /delete-account=1/);
  const req = supa.slice(supa.indexOf('requestAccountDeletion'));
  assert.doesNotMatch(req.slice(0, req.indexOf("authFetch('/otp'")), /code_challenge/);
  assert.match(supa, /create_user: false/);
});
