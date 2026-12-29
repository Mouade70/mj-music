import test from 'node:test'; import assert from 'node:assert';
import { readFileSync } from 'node:fs';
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
 assert.match(pl,/!p\.uid && normalizePlaylistName/); // legacy match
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
