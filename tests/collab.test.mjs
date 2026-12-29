import './ts-loader.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const {
  makeInviteCode, normalizeInviteCode, isInviteCode,
  sanitizeTrackForShare, dedupeTracks,
} = await import('../src/engine/collab.ts');
const sql = readFileSync(new URL('../supabase/collab.sql', import.meta.url), 'utf8');
const legal = readFileSync(new URL('../src/legal.ts', import.meta.url), 'utf8');
const authGate = readFileSync(new URL('../src/components/AuthGate.tsx', import.meta.url), 'utf8');

test('invite codes are 8 unambiguous chars and normalize for typing', () => {
  const code = makeInviteCode(() => 0.5);
  assert.match(code, /^[A-Z0-9]{8}$/);
  assert.doesNotMatch(code, /[0O1IL]/);
  assert.equal(normalizeInviteCode(' ab-cd 2345 '), 'ABCD2345');
  assert.equal(isInviteCode('abcd2345'), true);
  assert.equal(isInviteCode('abc'), false);
  assert.equal(isInviteCode(''), false);
});

test('shared tracks carry metadata only — stream URLs are stripped', () => {
  const clean = sanitizeTrackForShare({
    id: 'saavn:x', source: 'saavn', sourceId: 'x', title: 'T', artist: 'A',
    cover: 'c', duration: 10,
    streams: { '320kbps': 'https://secret.example/a.mp3' },
    streamUrl: 'https://secret.example/b.mp3',
  });
  assert.equal(clean.streams, undefined);
  assert.equal(clean.streamUrl, undefined);
  assert.equal(clean.title, 'T');
  assert.equal(dedupeTracks([clean, clean, { ...clean, id: 'saavn:y' }]).length, 2);
});

test('collab.sql: tables, invite code, RLS and join RPC', () => {
  for (const table of ['shared_playlists', 'shared_playlist_members', 'shared_playlist_tracks']) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table}`));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
  }
  assert.match(sql, /invite_code text not null unique/);
  assert.match(sql, /join_shared_playlist/);
  assert.match(sql, /security definer/);
  assert.match(sql, /revoke all on function public\.join_shared_playlist\(text\) from public, anon/);
  assert.doesNotMatch(sql, /^\s+(stream_url|streams)\s/m);
});

test('legal EN/AR cover accounts, shared playlists and country flag', () => {
  assert.match(legal, /shared playlist/i);
  assert.match(legal, /قوائم مشتركة|القوائم المشتركة/);
  assert.match(legal, /one-time verification code/);
  assert.match(legal, /رمز تحقق/);
  assert.match(legal, /shown with its flag/);
  assert.match(legal, /يظهر مع علمه/);
  assert.doesNotMatch(legal, /لا يوجد حساب|بلا حساب،/);
});

test('AuthGate OTP is a typed code, not a link', () => {
  assert.match(authGate, /verifyEmailOtp/);
  assert.match(authGate, /autoComplete="one-time-code"/);
  assert.match(authGate, /t\.checkEmail/);
  assert.match(authGate, /t\.resendCode/);
});
