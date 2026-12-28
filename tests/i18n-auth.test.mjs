import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const i18n = readFileSync(new URL('../src/i18n.ts', import.meta.url), 'utf8');
const supa = readFileSync(new URL('../src/engine/supabase.ts', import.meta.url), 'utf8');

test('nine languages registered, RTL only Arabic', () => {
  for (const code of ['en', 'ar', 'fr', 'de', 'ru', 'uk', 'es', 'zh', 'ja']) {
    assert.match(i18n, new RegExp(`code: '${code}'`));
  }
  assert.match(i18n, /isRtlLang.*lang === 'ar'/s);
});

test('email OTP flow wired to Supabase Auth', () => {
  assert.match(supa, /sendEmailOtp/);
  assert.match(supa, /verifyEmailOtp/);
  assert.match(supa, /'\/otp'/);
  assert.match(supa, /'\/verify'/);
  assert.match(supa, /normalizeOtp/);
});
