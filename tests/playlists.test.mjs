import './ts-loader.mjs';
import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const { isSamePlaylist, findPlaylistMatch, mergeDuplicatePlaylists, playlistsChanged, playlistFingerprint } =
  await import('../src/engine/playlists.ts');
const tr = (id, extra = {}) => ({ id, source: 'saavn', sourceId: id, title: `Song ${id}`, artist: 'Artist', cover: '', duration: 200, ...extra });
const pl = (name, ids, extra = {}) => ({ name, createdAt: 1000, tracks: ids.map((i) => tr(i)), ...extra });
const read=(p)=>readFileSync(new URL(p,import.meta.url),'utf8');

test('duplicate playlists: stable uid, merge by name+overlap, safe cleanup',()=>{
 const pl=read('../src/engine/playlists.ts'), db=read('../src/db.ts');
 assert.match(db,/uid\?: string/); assert.match(db,/cover\?: string/);
 assert.match(pl,/export function isSamePlaylist/);
 assert.match(pl,/a\.uid === b\.uid/);
 assert.match(pl,/overlap >= Math\.min\(ka\.size, kb\.size\) \/ 2/);
 assert.match(pl,/export function mergeDuplicatePlaylists/);
 assert.match(pl,/dedupeTracks\(sorted\.flatMap/); // union, nothing lost
 assert.match(pl,/export function cleanupPlaylists/);
 assert.match(pl,/db\.playlists\.delete\(p\.id\)/);
});

test('sync pull can no longer duplicate the library',()=>{
 const sb=read('../src/engine/supabase.ts');
 assert.doesNotMatch(sb,/await db\.playlists\.where\('name'\)/);
 assert.match(sb,/mergeRemotePlaylists\(\(row\.playlists/);
 assert.match(sb,/cleanupPlaylists\(\)/); // push cleans first
 const pl=read('../src/engine/playlists.ts');
 assert.match(pl,/id: undefined/); // remote local ids stripped
 assert.match(pl,/findPlaylistMatch\(local, p\)/);
 assert.doesNotMatch(pl,/normalizePlaylistName\(x\.name\) === normalizePlaylistName\(p\.name\)/); // never name alone
});

test('add/import/create never duplicate playlist or track',()=>{
 const pl=read('../src/engine/playlists.ts'), app=read('../src/App.tsx');
 assert.match(pl,/export async function createPlaylist/);
 assert.match(pl,/export async function addTrackToPlaylist/);
 assert.match(pl,/trackKey\(t\) === trackKey\(track\)/);
 assert.match(app,/upsertImportedPlaylist\(name, tracks\)/);
 assert.match(app,/upsertImportedPlaylist\(plName, tracks/);
 assert.match(app,/mergeRemotePlaylists\(data\.playlists/);
 assert.doesNotMatch(app,/db\.playlists\.add\(/);
});

test('add-to-playlist feedback: toast, checkmark, haptic, double-tap guard',()=>{
 const app=read('../src/App.tsx'), css=read('../src/styles.css');
 assert.match(app,/showToast\(fillName\(added \? t\.addedToPlaylist : t\.alreadyInPlaylist/);
 assert.match(app,/navigator\.vibrate/);
 assert.match(app,/toast-success/);
 assert.match(app,/if \(p\.id == null \|\| addState\[p\.id\]\) return/);
 assert.match(css,/\.menu-added\{animation:menu-added-pop/);
 assert.match(css,/\.toast-check\{/);
});

test('playlist covers: auto collage, custom upload, choose from songs',()=>{
 const app=read('../src/App.tsx'), css=read('../src/styles.css'), pl=read('../src/engine/playlists.ts');
 assert.match(app,/function PlaylistCover/);
 assert.match(app,/collage-\$\{Math\.min\(arts\.length, 4\)\}/);
 assert.match(app,/fileToCoverDataUrl/);
 assert.match(app,/t\.uploadCover/); assert.match(app,/t\.chooseFromSongs/); assert.match(app,/t\.autoCover/);
 assert.match(pl,/export function playlistCoverArtworks/);
 assert.match(css,/\.playlist-cover\.collage-4/);
 assert.match(css,/\.playlist-cover-empty/);
 // library cards + menu rows show cover and name
 assert.match(app,/<PlaylistCover playlist=\{p\} className="card-art" \/>/);
 assert.match(app,/<PlaylistCover playlist=\{p\} className="menu-playlist-art" \/>/);
});

test('playlist strings in all 9 languages',()=>{
 const i18n=read('../src/i18n.ts'), fr=read('../src/locales/fr-de-es.ts'), ru=read('../src/locales/ru-uk-zh-ja.ts');
 for (const k of ['addedToPlaylist','alreadyInPlaylist','editCover','uploadCover','autoCover']) {
   assert.equal((i18n.match(new RegExp(k+':','g'))||[]).length,2,k);
   assert.equal((fr.match(new RegExp(k+':','g'))||[]).length,3,k);
   assert.equal((ru.match(new RegExp(k+':','g'))||[]).length,4,k);
 }
});

test('same name alone never merges: disjoint or empty track sets stay separate', () => {
  const existing = [pl('Chill', ['a', 'b', 'c']), pl('Empty', [])];
  // create/import with completely different songs -> distinct playlist
  assert.equal(findPlaylistMatch(existing, { name: 'Chill', tracks: [tr('x'), tr('y')] }), undefined);
  assert.equal(isSamePlaylist(pl('Chill', ['a', 'b']), pl('Chill', ['x', 'y'])), false);
  // empty new playlist sharing a name -> distinct, not swallowed
  assert.equal(findPlaylistMatch(existing, { name: 'Chill', tracks: [] }), undefined);
  assert.equal(findPlaylistMatch(existing, { name: 'Empty', tracks: [] }), undefined);
  assert.equal(findPlaylistMatch(existing, { name: 'Empty', tracks: [tr('a')] }), undefined);
  // cleanup keeps both same-name playlists
  assert.equal(mergeDuplicatePlaylists([pl('Chill', ['a', 'b']), pl('Chill', ['x', 'y'])]).length, 2);
});

test('duplicate import merges: sourceKey identity or name + track overlap', () => {
  const existing = [pl('Chill', ['a', 'b', 'c'], { sourceKey: 'spotify:1' }), pl('Focus', ['a', 'b', 'c', 'd'])];
  // same sourceKey merges even if every song changed upstream
  assert.equal(findPlaylistMatch(existing, { name: 'Renamed', tracks: [tr('x')], sourceKey: 'spotify:1' })?.name, 'Chill');
  // re-import without sourceKey: overlap >= half of the smaller list
  assert.equal(findPlaylistMatch(existing, { name: 'focus', tracks: [tr('a'), tr('b'), tr('z')] })?.name, 'Focus');
  // subset re-import merges
  assert.equal(findPlaylistMatch(existing, { name: 'Focus', tracks: [tr('a')] })?.name, 'Focus');
  // different sourceKey = different import, even same name + same songs
  assert.equal(findPlaylistMatch(existing, { name: 'Chill', tracks: [tr('a'), tr('b')], sourceKey: 'spotify:2' }), undefined);
  // different uid = deliberate copy, never merged by cleanup
  assert.equal(mergeDuplicatePlaylists([
    pl('Chill', ['a', 'b'], { uid: 'u1' }), pl('Chill', ['a', 'b'], { uid: 'u2' }),
  ]).length, 2);
  // legacy sync copy evidence: same name + same createdAt, one empty
  assert.equal(isSamePlaylist(pl('Chill', [], { createdAt: 42 }), pl('Chill', ['a'], { createdAt: 42 })), true);
  assert.equal(isSamePlaylist(pl('Chill', [], { createdAt: 42 }), pl('Chill', ['a'], { createdAt: 43 })), false);
});

test('merge grouping is not transitive through a bridge copy', () => {
  const merged = mergeDuplicatePlaylists([
    pl('Mix', ['a', 'b']), pl('Mix', ['a', 'c']), pl('Mix', ['c', 'd']),
  ]);
  assert.equal(merged.length, 2); // a/b + a/c merge; c/d is disjoint from the anchor
});

test('cleanup change detection compares full contents, not counts', () => {
  const base = { ...pl('Chill', ['a', 'b'], { id: 1, uid: 'u1', cover: 'c1', coverSource: 'custom' }) };
  assert.equal(playlistsChanged([base], [{ ...base }]), false);
  // key order does not matter
  assert.equal(playlistFingerprint(base), playlistFingerprint({ tracks: base.tracks, name: base.name, id: 1, uid: 'u1', createdAt: 1000, cover: 'c1', coverSource: 'custom' }));
  // same track count, different song
  assert.equal(playlistsChanged([base], [{ ...base, tracks: [tr('a'), tr('z')] }]), true);
  // same songs, reordered
  assert.equal(playlistsChanged([base], [{ ...base, tracks: [tr('b'), tr('a')] }]), true);
  // same songs, track metadata changed
  assert.equal(playlistsChanged([base], [{ ...base, tracks: [tr('a', { title: 'New title' }), tr('b')] }]), true);
  // cover-only change
  assert.equal(playlistsChanged([base], [{ ...base, cover: 'c2' }]), true);
  assert.equal(playlistsChanged([base], [{ ...base, cover: undefined, coverSource: undefined }]), true);
  // metadata-only changes
  assert.equal(playlistsChanged([base], [{ ...base, name: 'Chill 2' }]), true);
  assert.equal(playlistsChanged([base], [{ ...base, updatedAt: 2000 }]), true);
  assert.equal(playlistsChanged([base], [{ ...base, uid: 'u2' }]), true);
  // row removed / added
  assert.equal(playlistsChanged([base, { ...base, id: 2 }], [base]), true);
  assert.equal(playlistsChanged([base], [base, { ...base, id: 2 }]), true);
});
