import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { parseOAuthCallback, cleanCallbackUrl, decodeJwtPayload } =
  await import('../src/engine/oauth.ts');

const b64url = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

test('implicit hash callback parses session', () => {
  const cb = parseOAuthCallback(
    'https://mj-music-zeta.vercel.app/#access_token=tok123&refresh_token=ref456&expires_in=3600&token_type=bearer');
  assert.equal(cb.kind, 'session');
  assert.equal(cb.accessToken, 'tok123');
  assert.equal(cb.refreshToken, 'ref456');
  assert.equal(cb.expiresIn, 3600);
});

test('PKCE code callback parses code', () => {
  const cb = parseOAuthCallback('https://mj-music-zeta.vercel.app/?code=authcode123');
  assert.deepEqual(cb, { kind: 'code', code: 'authcode123' });
});

test('error callback surfaces description', () => {
  const cb = parseOAuthCallback(
    'https://mj-music-zeta.vercel.app/#error=access_denied&error_description=User+cancelled');
  assert.equal(cb.kind, 'error');
  assert.match(cb.error, /cancelled/i);
});

test('plain URL is not a callback; clean strips auth params', () => {
  assert.equal(parseOAuthCallback('https://mj-music-zeta.vercel.app/'), null);
  assert.equal(
    cleanCallbackUrl('https://mj-music-zeta.vercel.app/?code=x&keep=1#access_token=y'),
    '/?keep=1');
});

test('JWT payload decodes without padding, unicode-safe', () => {
  const token = `h.${b64url({ sub: 'user-1', email: 'a@b.dz', name: 'معاذ' })}.s`;
  const payload = decodeJwtPayload(token);
  assert.equal(payload.sub, 'user-1');
  assert.equal(payload.name, 'معاذ');
});

test('Google sign-in uses PKCE and gate closes on session', () => {
  const supa = readFileSync(new URL('../src/engine/supabase.ts', import.meta.url), 'utf8');
  const oauth = readFileSync(new URL('../src/engine/oauth.ts', import.meta.url), 'utf8');
  assert.match(oauth, /code_challenge_method.*s256/);
  assert.match(supa, /buildGoogleAuthorizeUrl/);
  assert.match(supa, /grant_type=pkce/);
  const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
  assert.match(app, /captureOAuthRedirect\(\)/);
  assert.match(app, /currentSession\(\)/);
  const gate = readFileSync(new URL('../src/components/AuthGate.tsx', import.meta.url), 'utf8');
  assert.match(gate, /currentSession\(\)/);
});
