import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const supa = readFileSync(new URL('../src/engine/supabase.ts', import.meta.url), 'utf8');
const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8');
const index = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
test('notifications: bell, announcement, releases, followed, empty state', () => {
  for (const x of ['bell-btn','NotificationsView','fromAdmin','followedArtists','newReleases','noNotifications'])
    assert.ok(app.includes(x), x);
});
test('account photo from Google metadata, not initials', () => {
  assert.match(supa, /meta\.avatar_url \|\| meta\.picture/);
  assert.match(app, /avatarUrl: me\?\.avatarUrl/);
  assert.match(app, /referrerPolicy="no-referrer"/);
});
test('admin restored: role fetch retries auth, settings Admin row', () => {
  assert.match(supa, /forceRefresh/);
  assert.match(app, /label=\{t\.adminLabel\}/);
});
test('no red bottom bar: neutral theme/manifest', () => {
  assert.doesNotMatch(vite, /theme_color: '#FA2D48'/);
  assert.match(vite, /manifest-v4/);
  assert.match(index, /prefers-color-scheme: light/);
});
