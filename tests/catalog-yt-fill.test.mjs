// Catalogue fill (2026-12-30): Adele "21" showed every track except
// Rolling in the Deep as unavailable, and Jul's Top Songs stopped at
// 2 — Saavn simply does not carry those originals. Official
// tracklist/top titles now match to YouTube Music videoIds (album /
// artist browse first, per-track search for the rest) so rows are
// playable via YTM stream -> Invidious -> official embed.
import './ts-loader.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const yt = await import('../src/engine/ytmusic.ts');
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const item = (over) => ({
  kind: 'song', videoId: 'abcdefghijk', browseId: null, title: 'Song',
  artist: 'Adele', artistBrowseId: null, album: null, albumBrowseId: null,
  duration: 200, year: null, explicit: 'unknown', ...over,
});
const track = (over) => yt.ytItemToTrack(item(over));

function mockApi(routes) {
  const calls = [];
  const prev = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = new URL(String(url), 'https://mj.test');
    const params = Object.fromEntries(u.searchParams);
    calls.push(params);
    const body = routes(params);
    return { json: async () => body };
  };
  return { calls, restore: () => { globalThis.fetch = prev; } };
}

/* ---------- credit-aware matching ---------- */

test('ytArtistCreditScore: collabs count, short-name strangers and cover channels do not', () => {
  assert.equal(yt.ytArtistCreditScore('Theodora & Jul', 'Jul'), 1);
  assert.equal(yt.ytArtistCreditScore('Kofs, Soso Maness, Elams, JUL, SCH', 'Jul'), 1);
  assert.equal(yt.ytArtistCreditScore('SCH', 'Jul', 'Mode Akimbo (feat. Jul)'), 1);
  assert.equal(yt.ytArtistCreditScore('JUL', 'Jul'), 1);
  assert.equal(yt.ytArtistCreditScore('JULIINE SUMAN', 'Jul'), 0);
  assert.equal(yt.ytArtistCreditScore('Adele - Piano Covers', 'Adele'), 0);
  assert.equal(yt.ytArtistCreditScore('Vernis Rouge', 'Jul'), 0);
});

test('pickYtMatch: Adele original wins, covers/karaoke/strangers rejected', () => {
  const candidates = [
    track({ title: 'Someone Like You (Karaoke Version)', artist: 'Zoom Karaoke', videoId: 'karaoke0001', duration: 286 }),
    track({ title: 'Someone Like You', artist: 'Adele - Piano Covers', videoId: 'pianocover1', duration: 286 }),
    track({ title: 'Someone Like You', artist: 'Adele', videoId: 'hLQl3WQQoQ0', duration: 286 }),
  ];
  const hit = yt.pickYtMatch(candidates, { title: 'Someone Like You', artist: 'Adele', duration: 286 });
  assert.equal(hit.ytVideoId, 'hLQl3WQQoQ0');
  // Jul collab credited to Theodora first still matches Jul.
  const zou = yt.pickYtMatch(
    [track({ title: 'ZOU BISOU', artist: 'Theodora & Jul', videoId: 'x8JraA4K14c', duration: 163 })],
    { title: 'ZOU BISOU', artist: 'Jul' });
  assert.equal(zou.ytVideoId, 'x8JraA4K14c');
  // Same title, different artist: never a stand-in.
  assert.equal(yt.pickYtMatch(
    [track({ title: 'Bande organisée', artist: 'Vernis Rouge', videoId: 'llh6gXX9Qe0', duration: 128 })],
    { title: 'Bande organisée', artist: 'Jul', duration: 356 }), null);
  // Duration far off = different recording.
  assert.equal(yt.pickYtMatch(candidates, { title: 'Someone Like You', artist: 'Adele', duration: 120 }), null);
});

/* ---------- album browse: Adele 21 ---------- */

const ADELE_21 = [
  ['Rolling in the Deep', 'rYEDA3JcQqw', 229], ['Rumour Has It', 'A8IRqCJVkOo', 224],
  ['Turning Tables', 'FRa2lpHWRZo', 250], ["Don't You Remember", 'at-_5h2r3Vc', 244],
  ['Set Fire to the Rain', 'uJdu4Lfy8aI', 243], ["He Won't Go", 'dCQefdyqavQ', 279],
  ['Take It All', '0NXQOlkAXFs', 229], ["I'll Be Waiting", 'ttfKlH2xkwo', 242],
  ['One And Only', 'DPHtuiq6jeM', 349], ['Lovesong', 'NSec3LfUWxE', 317],
  ['Someone Like You', 'hLQl3WQQoQ0', 286],
];

test('ytAlbumTracks: Adele 21 browse gives every track a videoId', async () => {
  yt.resetYtMusicState();
  const { calls, restore } = mockApi((p) => {
    if (p.action === 'search') return { ok: true, albums: [
      item({ kind: 'album', videoId: null, browseId: 'MPREb_25', title: '25', artist: 'Adele' }),
      item({ kind: 'album', videoId: null, browseId: 'MPREb_21', title: '21', artist: 'Adele' }),
      item({ kind: 'album', videoId: null, browseId: 'MPREb_fake', title: '21', artist: 'Someone Else' }),
    ] };
    if (p.action === 'browse' && p.browseId === 'MPREb_21') return { ok: true, name: '21',
      songs: ADELE_21.map(([title, videoId, duration]) =>
        item({ title, videoId, duration, artist: null })) };
    return { ok: true, songs: [] };
  });
  try {
    const songs = await yt.ytAlbumTracks('Adele', '21');
    assert.equal(songs.length, 11);
    assert.ok(songs.every((t) => /^[A-Za-z0-9_-]{11}$/.test(t.ytVideoId)));
    assert.ok(songs.every((t) => t.artist === 'Adele' && t.album === '21' && t.cover === ''));
    assert.equal(songs.find((t) => t.title === 'Someone Like You').ytVideoId, 'hLQl3WQQoQ0');
    assert.equal(calls.filter((c) => c.action === 'browse').length, 1, 'exact album only, no stranger browse');
  } finally { restore(); yt.resetYtMusicState(); }
});

test('ytAlbumTracks: same-title stranger album is never merged', async () => {
  yt.resetYtMusicState();
  const { restore } = mockApi((p) => p.action === 'search'
    ? { ok: true, albums: [item({ kind: 'album', videoId: null, browseId: 'MPREb_fake', title: '21', artist: 'Someone Else' })] }
    : { ok: true, songs: [item({}), item({ title: 'Other', videoId: 'bcdefghijkl' })] });
  try {
    assert.deepEqual(await yt.ytAlbumTracks('Adele', '21'), []);
  } finally { restore(); yt.resetYtMusicState(); }
});

/* ---------- artist browse: Jul ---------- */

test('ytArtistTopTracks: empty same-name channel rejected, real Jul credited songs ship', async () => {
  yt.resetYtMusicState();
  const { restore } = mockApi((p) => {
    if (p.action === 'search') return { ok: true, artists: [
      item({ kind: 'artist', videoId: null, browseId: 'UCemptyJul00000000000', title: 'Jul', artist: 'Jul' }),
      item({ kind: 'artist', videoId: null, browseId: 'UCYO-8CIkoBoUG2nOWz57Q9g', title: 'Jul', artist: 'Jul' }),
    ] };
    if (p.browseId === 'UCemptyJul00000000000') return { ok: true, name: 'Jul', songs: [], albums: [] };
    return { ok: true, name: 'Jul', songs: [
      item({ title: "J'oublie tout", artist: 'JUL', videoId: 'RIOH1iIFfQc', duration: 317 }),
      item({ title: 'Ma jolie', artist: 'JUL', videoId: 'R6QF54ZjOfs', duration: 200 }),
      item({ title: 'Tchikita', artist: 'JUL', videoId: '6klk8J2Y_ew', duration: 195 }),
      item({ title: 'Se Grita', artist: 'Morad & Jul', videoId: 'mdRB80JfqyE', duration: 180 }),
      item({ title: 'Stranger Song', artist: 'JULIINE SUMAN', videoId: 'stranger001', duration: 180 }),
    ] };
  });
  try {
    const songs = await yt.ytArtistTopTracks('Jul');
    assert.equal(songs.length, 4, 'only songs credited to Jul');
    assert.ok(songs.every((t) => t.ytVideoId));
    assert.equal(songs.find((t) => t.title === 'Tchikita').ytVideoId, '6klk8J2Y_ew');
  } finally { restore(); yt.resetYtMusicState(); }
});

/* ---------- per-track fill + playback matching scope ---------- */

test('matchYtCatalogTrack preserves official metadata, carries videoId', async () => {
  yt.resetYtMusicState();
  const { restore } = mockApi(() => ({ ok: true, songs: [
    item({ title: 'Set Fire to the Rain', artist: 'ANDONIS', videoId: 'zyyNB90ZcoM', duration: 151 }),
    item({ title: 'Set Fire to the Rain', artist: 'Adele', videoId: 'uJdu4Lfy8aI', duration: 243 }),
  ] }));
  try {
    const hit = await yt.matchYtCatalogTrack({
      title: 'Set Fire to the Rain', artist: 'Adele', duration: 243,
      album: '21', cover: 'https://is1-ssl.mzstatic.com/21.jpg',
    });
    assert.equal(hit.source, 'ytmusic');
    assert.equal(hit.ytVideoId, 'uJdu4Lfy8aI');
    assert.equal(hit.album, '21');
    assert.equal(hit.cover, 'https://is1-ssl.mzstatic.com/21.jpg', 'official cover, never a YT thumb');
  } finally { restore(); yt.resetYtMusicState(); }
});

test('matchYtVideo still matches while player scope is bot-blocked (Invidious/embed need the id)', async () => {
  yt.resetYtMusicState();
  yt.noteYtFailure('bot_blocked', 'player');
  assert.equal(yt.ytHealth('player').available, false);
  assert.equal(yt.ytHealth('catalog').available, true);
  const { calls, restore } = mockApi(() => ({ ok: true, songs: [
    item({ title: 'Tchikita', artist: 'JUL', videoId: '6klk8J2Y_ew', duration: 195 }),
  ] }));
  try {
    const id = await yt.matchYtVideo({
      id: 'saavn:1', source: 'saavn', sourceId: '1', title: 'Tchikita',
      artist: 'Jul', cover: '', duration: 195,
    });
    assert.equal(id, '6klk8J2Y_ew');
    assert.equal(calls.length, 1, 'catalogue search ran despite player cooldown');
  } finally { restore(); yt.resetYtMusicState(); }
});

/* ---------- wiring: album/artist pages + playback ladder ---------- */

test('album/artist pages fill from YTM; playback uses videoId via Invidious/embed', () => {
  const saavn = read('src/engine/saavn.ts');
  assert.match(saavn, /ytAlbumTracks\(artistName, title\)/);
  assert.match(saavn, /fillYtCatalogTracks\(ytMissing\.map/);
  assert.match(saavn, /mergeYtAlbumSongs\(songs, \[\.\.\.ytBrowse, \.\.\.ytFilled\]/);
  assert.match(saavn, /fillArtistTopSongs\(\s*rankedSaavn, base\.name/);
  assert.match(saavn, /ytArtistTopTracks\(name\)/);
  assert.match(saavn, /page\.topSongs\.length >= 10/);
  const store = read('src/store.ts');
  assert.match(store, /ytMatchEligible/);
  assert.match(store, /ytDirectEligible/);
  assert.match(store, /\(!url \|\| carriedYtId\)\s*\n?\s*\? invidiousAudioUrl\(videoId/);
  assert.match(store, /invidiousAudioUrl\(videoId/);
  assert.match(store, /startEmbed\(get, set, track, ytVideoId, req\)/);
  const ytmusic = read('src/engine/ytmusic.ts');
  assert.doesNotMatch(ytmusic, /forPlayback && !ytHealth\('player'\)/);
  // Cached thin pages must not mask the fill.
  const app = read('src/App.tsx');
  assert.match(app, /artist:v4:/);
  assert.match(app, /album:v3:/);
});

test('strict match: near-title / fuzzy-artist / wrong-album strangers rejected', () => {
  const want = { title: 'Set Fire to the Rain', artist: 'Adele', duration: 243, album: '21' };
  const exact = track({ videoId: 'uJdu4Lfy8aI', title: 'Set Fire to the Rain', artist: 'Adele', album: '21', duration: 243 });
  const nearTitle = track({ videoId: 'aaaaaaaaaaa', title: 'Fire to the Rain', artist: 'Adele', album: '21', duration: 243 });
  const fuzzyArtist = track({ videoId: 'bbbbbbbbbbb', title: 'Set Fire to the Rain', artist: 'Adela', album: '21', duration: 243 });
  const wrongAlbum = track({ videoId: 'ccccccccccc', title: 'Set Fire to the Rain', artist: 'Adele', album: '25', duration: 243 });
  const longDur = track({ videoId: 'ddddddddddd', title: 'Set Fire to the Rain', artist: 'Adele', album: '21', duration: 260 });
  assert.equal(yt.pickYtMatch([nearTitle, fuzzyArtist, longDur, exact], want).ytVideoId, 'uJdu4Lfy8aI');
  assert.equal(yt.pickYtMatch([nearTitle], want), null);
  assert.equal(yt.pickYtMatch([fuzzyArtist], want), null);
  assert.equal(yt.pickYtMatch([longDur], want), null);
  assert.ok(yt.ytMatchScore(exact, want.title, want.artist, want.duration, want.album)
    > yt.ytMatchScore(wrongAlbum, want.title, want.artist, want.duration, want.album));
  const store = read('src/store.ts');
  assert.match(store, /carriedYtId/);
  assert.ok(store.indexOf('invidiousAudioUrl(videoId') < store.indexOf('audiusMatch(track.title'));
});
