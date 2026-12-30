import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const {
  NATIVE_AUTH_REDIRECT, isNativeAuthCallback, buildGoogleAuthorizeUrl,
  parseOAuthCallback,
} = await import('../src/engine/oauth.ts');

test('native auth redirect is the exact APK deep link', () => {
  assert.equal(NATIVE_AUTH_REDIRECT, 'https://mj-music-zeta.vercel.app/auth-return.html');
  assert.equal(isNativeAuthCallback('https://mj-music-zeta.vercel.app/auth-return.html?code=abc'), true);
  assert.equal(isNativeAuthCallback('app.mjmusic.android://auth-callback?code=abc'), true);
  assert.equal(isNativeAuthCallback('app.mjmusic.android://auth-callback/?code=abc'), true);
  assert.equal(isNativeAuthCallback('app.mjmusic.android://auth-callback?error=access_denied'), true);
  // Anything else arriving via appUrlOpen is not an auth callback.
  assert.equal(isNativeAuthCallback('app.mjmusic.android://search?q=x'), false);
  assert.equal(isNativeAuthCallback('app.mjmusic.android://auth-callback.evil.com?code=abc'), false);
  assert.equal(isNativeAuthCallback('https://mj-music-zeta.vercel.app/?code=abc'), false);
  assert.equal(isNativeAuthCallback('app.mjmusic.android://user@auth-callback?code=abc'), false);
  assert.equal(isNativeAuthCallback('not a url'), false);
  assert.deepEqual(
    parseOAuthCallback('app.mjmusic.android://auth-callback?code=abc123'),
    { kind: 'code', code: 'abc123' });
});

test('authorize URL: native deep link + PKCE, web origin unchanged', () => {
  const native = new URL(buildGoogleAuthorizeUrl(
    'https://example.supabase.co/', NATIVE_AUTH_REDIRECT, 'challenge123'));
  assert.equal(native.origin + native.pathname,
    'https://example.supabase.co/auth/v1/authorize');
  assert.equal(native.searchParams.get('provider'), 'google');
  assert.equal(native.searchParams.get('redirect_to'),
    'https://mj-music-zeta.vercel.app/auth-return.html');
  assert.equal(native.searchParams.get('code_challenge'), 'challenge123');
  assert.equal(native.searchParams.get('code_challenge_method'), 's256');

  const web = new URL(buildGoogleAuthorizeUrl(
    'https://example.supabase.co', 'https://mj-music-zeta.vercel.app/', 'challenge123'));
  assert.equal(web.searchParams.get('redirect_to'), 'https://mj-music-zeta.vercel.app/');
  // Web implicit fallback: no challenge params at all.
  const implicit = new URL(buildGoogleAuthorizeUrl(
    'https://example.supabase.co', 'https://mj-music-zeta.vercel.app/'));
  assert.equal(implicit.searchParams.get('code_challenge'), null);
});

test('no guest mode anywhere in the auth surfaces', () => {
  const gate = read('src/components/AuthGate.tsx');
  assert.doesNotMatch(gate, /continueGuest|auth-guest/);
  assert.match(gate, /googlePending/); // Custom Tab return/cancel handling

  const app = read('src/App.tsx');
  // Gate requires a session whose profile finished syncing; the app
  // behind it does not mount, and sign-out returns to the gate.
  assert.match(app, /!session \|\| !profile \|\| authedUserId !== session\.userId/);
  assert.match(app, /setAuthedUserId\(''\)/);
  assert.doesNotMatch(app, /t\.guest|signInToUpload/);

  const account = read('src/components/Account.tsx');
  assert.doesNotMatch(account, /t\.guest|guestSub|account-form/);

  for (const f of ['src/i18n.ts', 'src/locales/fr-de-es.ts', 'src/locales/ru-uk-zh-ja.ts'])
    assert.doesNotMatch(read(f), /\b(guest|continueGuest|guestSub|signInToUpload):/, f);
  assert.doesNotMatch(read('src/styles.css'), /auth-guest/);

  const legal = read('src/legal.ts') + read('src/legal-locales.ts');
  assert.doesNotMatch(legal, /account is optional|optional account|continue as a guest|compte optionnel|Konto ist optional|cuenta es opcional/);
});

test('APK Google login: Custom Tab out, deep link back, PKCE exchange', () => {
  const supa = read('src/engine/supabase.ts');
  assert.match(supa, /isNativeApp\(\)/);
  assert.match(supa, /NATIVE_AUTH_REDIRECT/);
  assert.match(supa, /openAuthTab\(url\)/);
  assert.match(supa, /export async function handleAuthCallbackUrl/);
  assert.match(supa, /isNativeAuthCallback\(href\)/);
  // Implicit tokens in a deep link are rejected (session fixation).
  assert.match(supa, /native && cb\.kind !== 'code'/);
  // Duplicate delivery (launch URL + appUrlOpen) shares one exchange.
  assert.match(supa, /oauthExchanges/);
  // Fresh session syncs profile + library.
  assert.match(supa, /pullLibrary\(\)\.catch/);
  assert.match(supa, /runLibrarySync\(\)\.catch/);
  // Web flow kept: same-origin redirect.
  assert.match(supa, /location\.origin\}\$\{location\.pathname\}/);

  const native = read('src/native.ts');
  assert.match(native, /registerPlugin<MjAuthPlugin>\('MjAuth'\)/);
  assert.match(native, /addListener\('appUrlOpen'/);
  assert.match(native, /getLaunchUrl\(\)/);
  assert.match(native, /initNativeAuthCallback/);

  const app = read('src/App.tsx');
  assert.match(app, /initNativeAuthCallback\(\(url\) => \{ void handleAuthCallbackUrl\(url\); \}\)/);

  const manifest = read('android/app/src/main/AndroidManifest.xml');
  assert.match(manifest, /android:scheme="app\.mjmusic\.android"/);
  assert.match(manifest, /android:host="auth-callback"/);
  assert.match(manifest, /android\.intent\.category\.BROWSABLE/);
  assert.match(manifest, /android\.support\.customtabs\.action\.CustomTabsService/);

  const main = read('android/app/src/main/java/app/mjmusic/android/MainActivity.java');
  assert.match(main, /registerPlugin\(MjAuthPlugin\.class\)/);
  assert.match(main, /@CapacitorPlugin\(name = "MjAuth"\)/);
  assert.match(main, /android\.support\.customtabs\.extra\.SESSION/);
  // Plugin only opens the exact Supabase Google authorize URL.
  assert.match(main, /"\/auth\/v1\/authorize"\.equals\(uri\.getPath\(\)\)/);
  assert.match(main, /"app\.mjmusic\.android:\/\/auth-callback"/);
});
