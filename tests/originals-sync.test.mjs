import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8');
const sb = readFileSync(new URL('../src/engine/supabase.ts', import.meta.url), 'utf8');
const orig = readFileSync(new URL('../src/engine/originals.ts', import.meta.url), 'utf8');
test('no volume slider in Now Playing dock', () => {
  assert.ok(!app.includes('np-volume'));
  assert.ok(app.includes('np-bottom'));
});
test('... menu: playlist, download, share, artist, album, lyrics, favorite', () => {
  for (const x of ['newPlaylist','downloadTrack','navigator.share','goArtist','goAlbum','mj-open-lyrics','db.favorites.put'])
    assert.ok(app.includes(x), x);
});
test('AI/cover/tribute filtered, verified badge', () => {
  assert.match(orig, /suno/); assert.match(orig, /keepOriginals/);
  assert.match(app, /VerifiedBadge/); assert.match(app, /#1d9bf0/);
});
test('library auto-upload triggers + visible status', () => {
  assert.match(sb, /runLibrarySync/); assert.match(sb, /mj-sync-status/);
  assert.ok((app.match(/scheduleLibrarySync\(/g) || []).length >= 8);
  assert.match(app, /mj-account/);
});
test('notifications real logic, no generic album junk', () => {
  const notif = app.slice(app.indexOf('function NotificationsView'), app.indexOf('function Cover'));
  assert.ok(!notif.includes('new album 2026'));
  assert.match(notif, /keepOriginals/); assert.match(notif, /heard/);
});
